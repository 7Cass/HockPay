import { DomainError } from './domain-error';

/** `paymentMethods` da checkout session fora de um subconjunto nao vazio de PIX e CREDIT_CARD. */
export class InvalidCheckoutPaymentMethodsError extends DomainError {
  constructor() {
    super(
      'paymentMethods must be a non-empty list of PIX and CREDIT_CARD.',
      'INVALID_CHECKOUT_PAYMENT_METHODS',
    );
  }
}
