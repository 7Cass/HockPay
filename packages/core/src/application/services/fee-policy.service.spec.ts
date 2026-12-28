import { describe, expect, it } from 'vitest';
import { FeePolicy } from './fee-policy.service';
import { InvalidPaymentAmountError } from '../../domain/errors/invalid-payment-amount.error';
import { PaymentMethod } from '../../domain/entities/payment.entity';

describe('FeePolicy', () => {
  const policy = new FeePolicy();

  it('calculates percent plus fixed fee', () => {
    expect(
      policy.calculate({
        amountInCents: 10_000,
        paymentMethod: PaymentMethod.PIX,
        terms: { feePercent: 1.5, feeFixed: 15 },
      }),
    ).toEqual({
      percentFeeInCents: 150,
      fixedFeeInCents: 15,
      feeInCents: 165,
      netAmountInCents: 9835,
    });
  });

  it('rejects a fee that would zero or invert the net amount', () => {
    expect(() =>
      policy.calculate({
        amountInCents: 100,
        paymentMethod: PaymentMethod.PIX,
        terms: { feePercent: 50, feeFixed: 80 },
      }),
    ).toThrow(InvalidPaymentAmountError);
  });

  it('names the method whose fee does not fit', () => {
    expect(() =>
      policy.calculate({
        amountInCents: 30,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        terms: { feePercent: 3.99, feeFixed: 39 },
      }),
    ).toThrow(/CREDIT_CARD/);
  });

  it.each([
    [5_000, 1.13, 57],
    [5_500, 0.7, 39],
    [5_000, 0.57, 29],
  ])('rounds the half cent up for %i cents at %d%%', (amountInCents, feePercent, expected) => {
    // Em ponto flutuante 5000 * 1.13 / 100 e 56.4999..., e o half-up virava 56.
    const result = policy.calculate({
      amountInCents,
      paymentMethod: PaymentMethod.PIX,
      terms: { feePercent, feeFixed: 0 },
    });
    expect(result.percentFeeInCents).toBe(expected);
  });
});
