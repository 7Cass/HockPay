import { InvalidPaymentAmountError } from '../../domain/errors/invalid-payment-amount.error';
import { CommercialTermsMethod, MethodTerms } from '../../domain/value-objects/commercial-terms.vo';

export interface FeeCalculationInput {
  amountInCents: number;
  /** Whose line of the Condicao comercial this is; the refusal names it. */
  paymentMethod: CommercialTermsMethod;
  terms: Pick<MethodTerms, 'feePercent' | 'feeFixed'>;
}

export interface FeeCalculationResult {
  feeInCents: number;
  netAmountInCents: number;
  percentFeeInCents: number;
  fixedFeeInCents: number;
}

export class FeePolicy {
  calculate(input: FeeCalculationInput): FeeCalculationResult {
    const { amountInCents, paymentMethod } = input;
    const { feePercent, feeFixed } = input.terms;

    if (!Number.isInteger(amountInCents) || amountInCents <= 0) {
      throw new InvalidPaymentAmountError(
        'Amount must be a positive integer in cents',
        amountInCents,
      );
    }

    // `feePercent` tem duas casas (Decimal(5,2)): em pontos-base ele e inteiro,
    // e a divisao de inteiros representa o meio-centavo exato. Multiplicar o
    // decimal direto erra o half-up: 5000 * 1.13 / 100 da 56.4999..., e a taxa
    // saia 56 em vez de 57.
    const feeBasisPoints = Math.round(feePercent * 100);
    const percentFeeInCents = Math.round((amountInCents * feeBasisPoints) / 10_000);
    const fixedFeeInCents = feeFixed;
    const feeInCents = percentFeeInCents + fixedFeeInCents;

    if (feeInCents >= amountInCents) {
      throw new InvalidPaymentAmountError(
        `The ${paymentMethod} fee must be less than the payment amount`,
        amountInCents,
      );
    }

    return {
      feeInCents,
      netAmountInCents: amountInCents - feeInCents,
      percentFeeInCents,
      fixedFeeInCents,
    };
  }
}
