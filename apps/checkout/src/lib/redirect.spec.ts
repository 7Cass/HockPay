import { describe, expect, it } from 'vitest';
import type { CheckoutPayment, CheckoutSession, PaymentStatus } from '@/types/checkout';
import { getCheckoutRedirectUrl } from './redirect';

const SUCCESS = 'https://loja.example/obrigado';
const CANCEL = 'https://loja.example/carrinho';

function session(overrides: Partial<CheckoutSession> = {}): CheckoutSession {
  return {
    id: 'cs_1',
    amount: 1000,
    currency: 'BRL',
    description: null,
    items: [],
    customerCollectionMode: 'GUEST',
    customerInputState: { hasDocument: false, hasName: false, hasEmail: false },
    status: 'OPEN',
    expiresAt: '2026-12-04T12:30:00.000Z',
    store: { name: 'Loja' },
    paymentId: null,
    successUrl: SUCCESS,
    cancelUrl: CANCEL,
    ...overrides,
  };
}

function payment(status: PaymentStatus): CheckoutPayment {
  return {
    id: 'pay_1',
    amount: 1000,
    currency: 'BRL',
    status,
    environment: 'TEST',
    expiresAt: '2026-12-04T12:30:00.000Z',
    createdAt: '2026-12-04T12:00:00.000Z',
  };
}

describe('getCheckoutRedirectUrl', () => {
  it.each<PaymentStatus>(['CONFIRMED', 'RELEASED'])(
    'pagamento %s volta para a successUrl',
    (status) => {
      expect(
        getCheckoutRedirectUrl(session({ status: 'COMPLETED', payment: payment(status) })),
      ).toBe(SUCCESS);
    },
  );

  it.each<PaymentStatus>(['EXPIRED', 'FAILED'])('pagamento %s volta para a cancelUrl', (status) => {
    expect(
      getCheckoutRedirectUrl(session({ status: 'COMPLETED', payment: payment(status) })),
    ).toBe(CANCEL);
  });

  it('pagamento estornado nao manda o comprador a lugar nenhum', () => {
    expect(
      getCheckoutRedirectUrl(session({ status: 'COMPLETED', payment: payment('REFUNDED') })),
    ).toBeUndefined();
  });

  it('pagamento pendente segura o comprador na tela', () => {
    expect(
      getCheckoutRedirectUrl(session({ status: 'COMPLETED', payment: payment('PENDING') })),
    ).toBeUndefined();
  });

  it('o estado do pagamento manda sobre o da sessao', () => {
    expect(
      getCheckoutRedirectUrl(session({ status: 'EXPIRED', payment: payment('CONFIRMED') })),
    ).toBe(SUCCESS);
  });

  it('sessao expirada sem pagamento volta para a cancelUrl', () => {
    expect(getCheckoutRedirectUrl(session({ status: 'EXPIRED' }))).toBe(CANCEL);
  });

  it('sessao aberta sem pagamento nao redireciona', () => {
    expect(getCheckoutRedirectUrl(session())).toBeUndefined();
  });

  it('sem URL configurada pela loja, nao redireciona', () => {
    expect(
      getCheckoutRedirectUrl(
        session({ status: 'COMPLETED', payment: payment('CONFIRMED'), successUrl: null }),
      ),
    ).toBeUndefined();
  });

  it.each(['loja.example/obrigado', 'ftp://loja.example/obrigado', 'javascript:alert(1)'])(
    'URL de retorno sem http(s) nao redireciona: %s',
    (url) => {
      expect(
        getCheckoutRedirectUrl(session({ successUrl: url, payment: payment('CONFIRMED') })),
      ).toBeUndefined();
    },
  );
});
