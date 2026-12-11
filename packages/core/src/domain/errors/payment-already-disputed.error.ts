import { DomainError } from './domain-error';

/** A payment has at most one Disputa. */
export class PaymentAlreadyDisputedError extends DomainError {
  constructor(paymentId: string) {
    super(`Payment ${paymentId} already has a dispute`, 'PAYMENT_ALREADY_DISPUTED');
  }
}
