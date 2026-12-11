import { DomainError } from './domain-error';

/**
 * Only a CONFIRMED credit card payment that is not fully refunded can be
 * disputed: not Pix, not a declined or released card, not one refunded in
 * full.
 */
export class PaymentNotDisputableError extends DomainError {
  constructor(paymentId: string, why: string) {
    super(`Payment ${paymentId} cannot be disputed: ${why}`, 'PAYMENT_NOT_DISPUTABLE');
  }
}
