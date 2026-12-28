import { describe, expect, it } from 'vitest';
import { FeePolicy } from './fee-policy.service';
import { InvalidPaymentAmountError } from '../../domain/errors/invalid-payment-amount.error';
import { PaymentMethod } from '../../domain/entities/payment.entity';
import { DEFAULT_COMMERCIAL_TERMS } from '../../domain/value-objects/commercial-terms.vo';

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

  it.each([
    [PaymentMethod.PIX, 10_000, 119, 9_881],
    [PaymentMethod.CREDIT_CARD, 10_000, 438, 9_562],
    // O menor valor que cabe em cada linha: um centavo a menos no cartao recusa.
    [PaymentMethod.PIX, 1, 0, 1],
    [PaymentMethod.CREDIT_CARD, 42, 41, 1],
  ] as const)(
    'charges a new store the %s line on %i cents',
    (paymentMethod, amountInCents, feeInCents, netAmountInCents) => {
      expect(
        policy.calculate({
          amountInCents,
          paymentMethod,
          terms: DEFAULT_COMMERCIAL_TERMS[paymentMethod],
        }),
      ).toMatchObject({ feeInCents, netAmountInCents });
    },
  );

  it('refuses a new store card one cent below the smallest that covers its fee', () => {
    expect(() =>
      policy.calculate({
        amountInCents: 41,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        terms: DEFAULT_COMMERCIAL_TERMS.CREDIT_CARD,
      }),
    ).toThrow(InvalidPaymentAmountError);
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
