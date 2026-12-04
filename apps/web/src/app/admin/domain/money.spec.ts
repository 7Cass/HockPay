import { formatCents, parseReaisToCents, refundFeeShare } from './money';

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
});
