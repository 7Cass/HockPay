import type { WithdrawalPolicy } from './api-contracts';
import {
  formatCents,
  parseReaisToCents,
  refundFeeShare,
  withdrawalAmountProblem,
  withdrawalUnavailable,
} from './money';

const POLICY: WithdrawalPolicy = {
  policy: {
    feeInCents: 199,
    minAmountInCents: 1000,
    maxAmountInCents: 500000,
    dailyAmountLimitInCents: 1000000,
    dailyCountLimit: 10,
  },
  today: {
    requestedAmountInCents: 0,
    requestedCount: 0,
    remainingAmountInCents: 1000000,
    remainingCount: 10,
  },
};

function withToday(today: Partial<WithdrawalPolicy['today']>): WithdrawalPolicy {
  return { ...POLICY, today: { ...POLICY.today, ...today } };
}

// O parser é testado onde mora, em `core/money/reais.spec.ts`. Aqui fica só o
// que é da mesa, e a garantia de que ela recebe o parser estrito, e não outro.
describe('admin money', () => {
  it('hands the desk the strict parser', () => {
    expect(parseReaisToCents('1.234,56')).toBe(123456);
    expect(parseReaisToCents('10.50')).toBeNull();
  });

  it('writes cents as reais for sentences built in code', () => {
    // O espaço entre símbolo e número é não separável no Intl.
    expect(formatCents(123456).replace(/\s/g, ' ')).toBe('R$ 1.234,56');
  });

  it('splits the fee over the running total, so partial refunds add up to the fee', () => {
    // 100 centavos com taxa 17, estornados em 50 + 50: 9 e depois 8, não 9 + 9.
    const first = refundFeeShare({
      paymentAmount: 100,
      paymentFee: 17,
      alreadyRefunded: 0,
      feeAlreadyRefunded: 0,
      refundAmount: 50,
    });
    const second = refundFeeShare({
      paymentAmount: 100,
      paymentFee: 17,
      alreadyRefunded: 50,
      feeAlreadyRefunded: first,
      refundAmount: 50,
    });

    expect([first, second]).toEqual([9, 8]);
  });

  describe('withdrawal policy, as the desk warns with it', () => {
    it('lets the desk open the withdrawal when the balance and the day allow one', () => {
      expect(withdrawalUnavailable(25000, 'LIVE', POLICY)).toBeNull();
    });

    it('closes the door when the day is spent, before looking at the balance', () => {
      const reason = withdrawalUnavailable(0, 'LIVE', withToday({ remainingCount: 0 }));

      expect(reason).toContain('10 saques do dia em LIVE');
    });

    it('closes the door when what is left of the day is below the minimum', () => {
      const reason = withdrawalUnavailable(
        25000,
        'TEST',
        withToday({ remainingAmountInCents: 500 }),
      );

      expect(reason).toContain('abaixo do mínimo');
    });

    it('closes the door when the balance is below the minimum', () => {
      expect(withdrawalUnavailable(500, 'TEST', POLICY)).toContain('abaixo do mínimo');
    });

    it('names the first problem with an amount, in the order the API checks', () => {
      expect(withdrawalAmountProblem(999, 25000, 'LIVE', POLICY)).toContain('mínimo');
      expect(withdrawalAmountProblem(500001, 9999999, 'LIVE', POLICY)).toContain('máximo');
      expect(
        withdrawalAmountProblem(5000, 25000, 'LIVE', withToday({ remainingAmountInCents: 4000 })),
      ).toContain('hoje ainda cabem');
      expect(withdrawalAmountProblem(30000, 25000, 'LIVE', POLICY)).toBe(
        'maior que o disponível em LIVE',
      );
      expect(withdrawalAmountProblem(5000, 25000, 'LIVE', POLICY)).toBe('');
    });

    it('uses the numbers the API sent', () => {
      const stricter = { ...POLICY, policy: { ...POLICY.policy, minAmountInCents: 50000 } };

      expect(withdrawalAmountProblem(25000, 99999, 'TEST', stricter)).toContain('500,00');
    });
  });
});
