import type { CheckoutSession } from '@/types/checkout';

/**
 * Para onde o checkout devolve o comprador, ou `undefined` se ele fica na tela.
 *
 * O estado do pagamento manda quando existe: confirmado ou liberado vai para
 * `successUrl`; expirado ou falho, para `cancelUrl`. Sem pagamento, so a sessao
 * expirada devolve (para `cancelUrl`). Pagamento pendente nunca redireciona.
 * URL sem esquema http(s) (gravada antes da API exigir) e ignorada: o
 * navegador a trataria como caminho relativo do checkout.
 */
export function getCheckoutRedirectUrl(session: CheckoutSession): string | undefined {
  const payment = session.payment;

  if (payment) {
    if (payment.status === 'CONFIRMED' || payment.status === 'RELEASED') {
      return toReturnUrl(session.successUrl);
    }
    if (payment.status === 'EXPIRED' || payment.status === 'FAILED') {
      return toReturnUrl(session.cancelUrl);
    }
    return undefined;
  }

  if (session.status === 'EXPIRED') {
    return toReturnUrl(session.cancelUrl);
  }

  return undefined;
}

function toReturnUrl(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
}
