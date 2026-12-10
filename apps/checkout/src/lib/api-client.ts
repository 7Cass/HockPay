import { env } from './env';
import type {
  CheckoutPaymentMethod,
  CheckoutSession,
  CheckoutPayment,
  PaymentLinkPublicSession,
  SessionStatus,
} from '@/types/checkout';
import type { CardPayload } from './cards';

/**
 * A API não respondeu de um jeito que diga algo sobre o checkout: 5xx, 429,
 * rede fora ou timeout. É diferente de "não existe": a página mostra "tente de
 * novo", e não "checkout não encontrado", para um comprador que ainda pode
 * pagar.
 */
export class CheckoutApiUnavailableError extends Error {
  constructor(readonly status?: number) {
    super(status ? `Checkout API answered ${status}` : 'Checkout API unreachable');
    this.name = 'CheckoutApiUnavailableError';
  }
}

/** O que a API recusou, lido do envelope `{ error: { code, message } }`. */
interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

/** Mensagens para o comprador, em português, por código de erro da API. */
const ERROR_MESSAGES: Record<string, string> = {
  INVALID_DOCUMENT: 'CPF ou CNPJ inválido. Confira os números.',
  CUSTOMER_DOCUMENT_REQUIRED: 'Informe o CPF ou CNPJ do pagador.',
  CHECKOUT_SESSION_EXPIRED: 'O tempo para pagar esgotou. Volte à loja e comece de novo.',
  CHECKOUT_SESSION_INVALID_STATUS: 'Este checkout já foi usado ou encerrado.',
  CHECKOUT_SESSION_NOT_FOUND: 'Checkout não encontrado.',
  PAYMENT_EXPIRED: 'Este Pix expirou.',
  PAYMENT_NOT_FOUND: 'Pagamento não encontrado.',
  PAYMENT_LINK_UNAVAILABLE: 'Este link expirou ou foi cancelado.',
  PAYMENT_LINK_NOT_FOUND: 'Link de pagamento não encontrado.',
  STORE_LIVE_NOT_ENABLED: 'A simulação não está disponível para pagamentos LIVE.',
  LIVE_ENVIRONMENT_NOT_ALLOWED: 'A simulação não está disponível para pagamentos LIVE.',
  INVALID_CARD: 'Confira os dados do cartão.',
  UNKNOWN_TEST_CARD: 'Este simulador só aceita os Cartões de teste. Use um número da lista.',
  PAYMENT_METHOD_NOT_ACCEPTED: 'Esta forma de pagamento não está disponível neste checkout.',
};

const UNAVAILABLE_MESSAGE = 'Não foi possível falar com o servidor. Tente de novo em instantes.';

/** A mensagem que o comprador lê para uma resposta de erro da API. */
export function apiErrorMessage(body: unknown, fallback: string): string {
  const error = (body as ApiErrorBody | null)?.error;
  if (error?.code && ERROR_MESSAGES[error.code]) return ERROR_MESSAGES[error.code];
  return error?.message || fallback;
}

/**
 * O token vem da URL que o comprador abriu. Ele vai escapado para a API, e um
 * caminho que não pode ser token (favicon.ico, robots.txt, sondas de bot) nem
 * sai daqui: os geradores da API emitem base64url ou hex.
 */
export function isPlausibleToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(token);
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${env.apiUrl}${path}`, { cache: 'no-store', ...init });
  } catch {
    throw new CheckoutApiUnavailableError();
  }
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => ({}));
}

/**
 * A sessão do checkout, ou `null` quando ela não existe (404).
 * Qualquer outra falha lança {@link CheckoutApiUnavailableError}.
 */
export async function fetchCheckoutSession(token: string): Promise<CheckoutSession | null> {
  if (!isPlausibleToken(token)) return null;

  const response = await request(`/checkout-sessions/${encodeURIComponent(token)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new CheckoutApiUnavailableError(response.status);

  return response.json();
}

export type PaymentLinkLookup =
  | { kind: 'ok'; session: PaymentLinkPublicSession }
  | { kind: 'not_found' }
  /** O link existe mas não aceita mais pagamento (cancelado ou expirado). */
  | { kind: 'unavailable'; message: string };

/**
 * O link público. 404 é "não existe"; 422 é "existe, mas cancelado ou
 * expirado" — antes os dois viravam `null`, e o polling mantinha na tela um
 * link que o servidor já recusava. Qualquer outra falha lança.
 */
export async function fetchPaymentLinkSession(token: string): Promise<PaymentLinkLookup> {
  if (!isPlausibleToken(token)) return { kind: 'not_found' };

  const response = await request(`/payment-links/public/${encodeURIComponent(token)}`);
  if (response.status === 404) return { kind: 'not_found' };
  if (response.status === 422) {
    return {
      kind: 'unavailable',
      message: apiErrorMessage(await readJson(response), 'Este link expirou ou foi cancelado.'),
    };
  }
  if (!response.ok) throw new CheckoutApiUnavailableError(response.status);

  return { kind: 'ok', session: await response.json() };
}

export async function simulatePaymentLink(
  token: string,
  action: 'pay' | 'fail',
  customer?: { document?: string; name?: string; email?: string },
): Promise<{ success: boolean; payment?: CheckoutPayment; error?: string }> {
  try {
    const response = await request(`/payment-links/public/${encodeURIComponent(token)}/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(action === 'pay' ? { customer } : {}),
    });

    if (!response.ok) {
      return {
        success: false,
        error: apiErrorMessage(await readJson(response), 'Não foi possível simular o pagamento.'),
      };
    }

    const data = await response.json();
    return { success: true, payment: data.payment };
  } catch (error) {
    console.error('Error simulating payment link:', error);
    return { success: false, error: UNAVAILABLE_MESSAGE };
  }
}

export interface FulfillPaymentChoice {
  paymentMethod: CheckoutPaymentMethod;
  card?: CardPayload;
}

export interface FulfillCheckoutResult {
  success: boolean;
  /** `OPEN` quando o cartao foi recusado: o comprador tenta de novo. */
  sessionStatus?: SessionStatus;
  /** O pagamento desta tentativa (no cartao recusado, com `declineReason`). */
  payment?: CheckoutPayment;
  error?: string;
}

/**
 * Paga a sessao com o metodo escolhido. Sem `choice`, Pix, como antes do
 * cartao. Uma Recusa nao e erro: volta `success` com a sessao `OPEN` e o
 * pagamento FAILED.
 */
export async function fulfillCheckoutSession(
  token: string,
  customerData: { document?: string; name?: string; email?: string },
  choice?: FulfillPaymentChoice,
): Promise<FulfillCheckoutResult> {
  try {
    const customer = Object.fromEntries(
      Object.entries(customerData).filter(([, value]) => value !== undefined && value !== ''),
    );

    const response = await request(`/checkout-sessions/${encodeURIComponent(token)}/fulfill`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ customer, ...choice }),
    });

    if (!response.ok) {
      const fallback =
        choice?.paymentMethod === 'CREDIT_CARD'
          ? 'Não foi possível pagar com o cartão.'
          : 'Não foi possível gerar o Pix.';
      return {
        success: false,
        error: apiErrorMessage(await readJson(response), fallback),
      };
    }

    const data = (await readJson(response)) as {
      sessionStatus?: SessionStatus;
      payment?: CheckoutPayment;
    };
    return { success: true, sessionStatus: data.sessionStatus, payment: data.payment };
  } catch (error) {
    console.error('Error fulfilling checkout session:', error);
    return { success: false, error: UNAVAILABLE_MESSAGE };
  }
}

export async function simulatePayment(
  paymentId: string,
  checkoutToken: string,
  action: 'confirm' | 'expire' | 'fail',
): Promise<{ success: boolean; payment?: CheckoutPayment; error?: string }> {
  try {
    const response = await request(
      `/payments/${encodeURIComponent(paymentId)}/simulate/${action}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ checkoutToken }),
      },
    );

    if (!response.ok) {
      return {
        success: false,
        error: apiErrorMessage(await readJson(response), 'Não foi possível simular o pagamento.'),
      };
    }

    const data = await response.json();
    return { success: true, payment: data.payment };
  } catch (error) {
    console.error('Error simulating payment:', error);
    return { success: false, error: UNAVAILABLE_MESSAGE };
  }
}
