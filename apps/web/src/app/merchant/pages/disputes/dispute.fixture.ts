import type { DisputeView } from '../../data/disputes';

/*
 * A Disputa dos specs das telas. Mora fora dos `.spec.ts` porque duas telas a
 * usam, e um spec importado por outro roda os testes dele de novo.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Uma Disputa como a API devolve, aberta há pouco num cartão de R$ 75,00. */
export function dispute(overrides: Partial<DisputeView> = {}): DisputeView {
  return {
    id: 'dsp-1111-2222',
    storeId: 'store-1',
    environment: 'TEST',
    paymentId: 'pay-1',
    status: 'OPEN',
    reason: 'fraudulent',
    amount: 7500,
    fee: 1500,
    currency: 'BRL',
    respondBy: new Date(Date.now() + 3 * DAY + HOUR).toISOString(),
    evidence: null,
    decision: null,
    openedAt: '2026-12-10T12:00:00.000Z',
    closedAt: null,
    updatedAt: '2026-12-10T12:00:00.000Z',
    payment: {
      id: 'pay-1',
      status: 'CONFIRMED',
      amount: 10000,
      totalRefunded: 2500,
      currency: 'BRL',
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '4242', expMonth: 12, expYear: 2030 },
      externalId: 'FIG-77',
      description: 'Camiseta',
      paidAt: '2026-12-01T12:00:00.000Z',
    },
    ...overrides,
  };
}
