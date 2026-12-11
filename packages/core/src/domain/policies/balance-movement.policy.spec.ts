import { describe, expect, it } from 'vitest';
import { balanceMovementFromLedger } from './balance-movement.policy';

const none = {
  paymentReceived: 0,
  paymentReleased: 0,
  refundDeducted: 0,
  withdrawalSent: 0,
  withdrawalReversed: 0,
  disputeOpened: 0,
  disputeWon: 0,
  feeCharged: 0,
};

describe('balanceMovementFromLedger', () => {
  it('moves pending by what was received in the period', () => {
    expect(balanceMovementFromLedger({ ...none, paymentReceived: 9_700 })).toEqual({
      available: 0,
      pending: 9_700,
    });
  });

  it('adds releases and reversed withdrawals to available, and takes refunds and withdrawals out', () => {
    // 10.000 liberados, 1.500 estornados, 4.000 sacados, 1.000 devolvidos de
    // um saque que falhou: 5.500.
    expect(
      balanceMovementFromLedger({
        ...none,
        paymentReceived: 12_000,
        paymentReleased: 10_000,
        refundDeducted: 1_500,
        withdrawalSent: 4_000,
        withdrawalReversed: 1_000,
      }),
    ).toEqual({ available: 5_500, pending: 12_000 });
  });

  it('takes the held amount and the Tarifa de Disputa out of available, and gives a won Disputa back', () => {
    // Duas Disputas de 3.000 abertas (6.000 retidos, 2 x 1.500 de tarifa) e
    // uma ganha: -6.000 - 3.000 + 3.000 = -6.000. A perdida nao mexe no
    // disponivel: o valor ja tinha saido dele na abertura.
    expect(
      balanceMovementFromLedger({
        ...none,
        disputeOpened: 6_000,
        feeCharged: 3_000,
        disputeWon: 3_000,
      }),
    ).toEqual({ available: -6_000, pending: 0 });
  });

  it('can go negative when more left available than came in', () => {
    expect(balanceMovementFromLedger({ ...none, withdrawalSent: 3_000 })).toEqual({
      available: -3_000,
      pending: 0,
    });
  });
});
