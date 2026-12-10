import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CheckoutApiUnavailableError,
  fetchCheckoutSession,
  fetchPaymentLinkSession,
  fulfillCheckoutSession,
  simulatePayment,
} from './api-client';
import { env } from './env';

const fetchMock = vi.fn<typeof fetch>();

/** Um token no formato que a API emite (32 bytes em base64url). */
const TOKEN = 'Q2hlY2tvdXRUb2tlbl9leGVtcGxvLTEyMzQ1Njc4OTA';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function apiError(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  // O cliente loga a falha antes de devolver o resultado degradado.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('fetchCheckoutSession', () => {
  it('busca a sessao publica sem cache', async () => {
    fetchMock.mockResolvedValue(json(200, { id: 'cs_1' }));

    await expect(fetchCheckoutSession(TOKEN)).resolves.toEqual({ id: 'cs_1' });
    expect(fetchMock).toHaveBeenCalledWith(`${env.apiUrl}/checkout-sessions/${TOKEN}`, {
      cache: 'no-store',
    });
  });

  it('devolve null quando a sessao nao existe', async () => {
    fetchMock.mockResolvedValue(json(404, {}));

    await expect(fetchCheckoutSession(TOKEN)).resolves.toBeNull();
  });

  it.each([500, 503, 429])(
    'nao chama %s de "nao encontrado": lanca indisponivel',
    async (status) => {
      fetchMock.mockResolvedValue(json(status, {}));

      await expect(fetchCheckoutSession(TOKEN)).rejects.toBeInstanceOf(CheckoutApiUnavailableError);
    },
  );

  it('rede fora tambem e indisponivel, nao "nao encontrado"', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(fetchCheckoutSession(TOKEN)).rejects.toBeInstanceOf(CheckoutApiUnavailableError);
  });

  it.each(['favicon.ico', 'robots.txt', 'wp-login.php', 'curto'])(
    'nem chama a API para %s, que nao pode ser token',
    async (path) => {
      await expect(fetchCheckoutSession(path)).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('fetchPaymentLinkSession', () => {
  it('404 e link que nao existe', async () => {
    fetchMock.mockResolvedValue(json(404, {}));

    await expect(fetchPaymentLinkSession(TOKEN)).resolves.toEqual({ kind: 'not_found' });
  });

  it('422 e link que existe mas foi cancelado ou expirou', async () => {
    fetchMock.mockResolvedValue(
      apiError(422, 'PAYMENT_LINK_UNAVAILABLE', 'Payment link is cancelled'),
    );

    await expect(fetchPaymentLinkSession(TOKEN)).resolves.toEqual({
      kind: 'unavailable',
      message: 'Este link expirou ou foi cancelado.',
    });
  });

  it('API fora lanca, em vez de esconder o link', async () => {
    fetchMock.mockResolvedValue(json(502, {}));

    await expect(fetchPaymentLinkSession(TOKEN)).rejects.toBeInstanceOf(
      CheckoutApiUnavailableError,
    );
  });
});

describe('fulfillCheckoutSession', () => {
  it('nao manda campo de comprador vazio', async () => {
    fetchMock.mockResolvedValue(json(201, {}));

    await expect(
      fulfillCheckoutSession(TOKEN, { document: '12345678909', name: '', email: undefined }),
    ).resolves.toEqual({ success: true });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init?.body as string)).toEqual({ customer: { document: '12345678909' } });
  });

  it('manda o metodo e o cartao, e uma Recusa volta como sucesso com a sessao aberta', async () => {
    const attempt = { id: 'pay_1', status: 'FAILED', declineReason: 'insufficient_funds' };
    fetchMock.mockResolvedValue(
      json(200, { sessionStatus: 'OPEN', paymentId: 'pay_1', payment: attempt }),
    );
    const card = {
      number: '4000000000009995',
      expMonth: 12,
      expYear: 2030,
      cvc: '123',
      holderName: 'ANA',
    };

    await expect(
      fulfillCheckoutSession(TOKEN, {}, { paymentMethod: 'CREDIT_CARD', card }),
    ).resolves.toEqual({ success: true, sessionStatus: 'OPEN', payment: attempt });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init?.body as string)).toEqual({
      customer: {},
      paymentMethod: 'CREDIT_CARD',
      card,
    });
  });

  it('numero fora do catalogo pede um Cartao de teste', async () => {
    fetchMock.mockResolvedValue(apiError(422, 'UNKNOWN_TEST_CARD', 'use um Cartao de teste'));

    await expect(
      fulfillCheckoutSession(TOKEN, {}, { paymentMethod: 'CREDIT_CARD' }),
    ).resolves.toEqual({
      success: false,
      error: 'Este simulador só aceita os Cartões de teste. Use um número da lista.',
    });
  });

  it('le o motivo do envelope da API e fala em portugues', async () => {
    fetchMock.mockResolvedValue(apiError(422, 'INVALID_DOCUMENT', 'Invalid document: 123'));

    await expect(fulfillCheckoutSession(TOKEN, { document: '123' })).resolves.toEqual({
      success: false,
      error: 'CPF ou CNPJ inválido. Confira os números.',
    });
  });

  it('codigo desconhecido mostra a mensagem que a API mandou', async () => {
    fetchMock.mockResolvedValue(apiError(400, 'SOMETHING_NEW', 'Algo especifico'));

    await expect(fulfillCheckoutSession(TOKEN, {})).resolves.toEqual({
      success: false,
      error: 'Algo especifico',
    });
  });

  it('sobrevive a queda de rede', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(fulfillCheckoutSession(TOKEN, {})).resolves.toEqual({
      success: false,
      error: 'Não foi possível falar com o servidor. Tente de novo em instantes.',
    });
  });

  it('escapa o token na URL', async () => {
    fetchMock.mockResolvedValue(json(201, {}));

    await fulfillCheckoutSession('a/b?c', {});

    expect(fetchMock.mock.calls[0][0]).toBe(`${env.apiUrl}/checkout-sessions/a%2Fb%3Fc/fulfill`);
  });
});

describe('simulatePayment', () => {
  it('explica a recusa de simular em LIVE pelo codigo da API', async () => {
    fetchMock.mockResolvedValue(apiError(422, 'STORE_LIVE_NOT_ENABLED', 'Store is not enabled'));

    await expect(simulatePayment('pay_1', TOKEN, 'confirm')).resolves.toEqual({
      success: false,
      error: 'A simulação não está disponível para pagamentos LIVE.',
    });
  });

  it('manda o token do checkout junto da acao', async () => {
    fetchMock.mockResolvedValue(json(200, { payment: { id: 'pay_1', status: 'CONFIRMED' } }));

    await expect(simulatePayment('pay_1', TOKEN, 'confirm')).resolves.toEqual({
      success: true,
      payment: { id: 'pay_1', status: 'CONFIRMED' },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `${env.apiUrl}/payments/pay_1/simulate/confirm`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ checkoutToken: TOKEN }) }),
    );
  });
});
