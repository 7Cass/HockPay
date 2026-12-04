import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCheckoutSession,
  fetchPaymentLinkSession,
  fulfillCheckoutSession,
  simulatePayment,
} from './api-client';
import { env } from './env';

const fetchMock = vi.fn<typeof fetch>();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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

    await expect(fetchCheckoutSession('tok')).resolves.toEqual({ id: 'cs_1' });
    expect(fetchMock).toHaveBeenCalledWith(`${env.apiUrl}/checkout-sessions/tok`, {
      cache: 'no-store',
    });
  });

  it('devolve null quando a sessao nao existe', async () => {
    fetchMock.mockResolvedValue(json(404, {}));

    await expect(fetchCheckoutSession('tok')).resolves.toBeNull();
  });
});

describe('fetchPaymentLinkSession', () => {
  it.each([404, 422])('trata %s como link indisponivel', async (status) => {
    fetchMock.mockResolvedValue(json(status, {}));

    await expect(fetchPaymentLinkSession('tok')).resolves.toBeNull();
  });
});

describe('fulfillCheckoutSession', () => {
  it('nao manda campo de comprador vazio', async () => {
    fetchMock.mockResolvedValue(json(201, {}));

    await expect(
      fulfillCheckoutSession('tok', { document: '12345678909', name: '', email: undefined }),
    ).resolves.toEqual({ success: true });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init?.body as string)).toEqual({ customer: { document: '12345678909' } });
  });

  it('devolve a mensagem da API quando a geracao do Pix falha', async () => {
    fetchMock.mockResolvedValue(json(422, { message: 'CPF obrigatorio' }));

    await expect(fulfillCheckoutSession('tok', {})).resolves.toEqual({
      success: false,
      error: 'CPF obrigatorio',
    });
  });

  it('sobrevive a queda de rede', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(fulfillCheckoutSession('tok', {})).resolves.toEqual({
      success: false,
      error: 'Network error',
    });
  });
});

describe('simulatePayment', () => {
  it('explica a recusa de simular em LIVE', async () => {
    fetchMock.mockResolvedValue(json(403, {}));

    await expect(simulatePayment('pay_1', 'tok', 'confirm')).resolves.toEqual({
      success: false,
      error: 'Simulation is not allowed for LIVE payments',
    });
  });

  it('manda o token do checkout junto da acao', async () => {
    fetchMock.mockResolvedValue(json(200, { payment: { id: 'pay_1', status: 'CONFIRMED' } }));

    await expect(simulatePayment('pay_1', 'tok', 'confirm')).resolves.toEqual({
      success: true,
      payment: { id: 'pay_1', status: 'CONFIRMED' },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `${env.apiUrl}/payments/pay_1/simulate/confirm`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ checkoutToken: 'tok' }) }),
    );
  });
});
