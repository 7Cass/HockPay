import { DomainError } from './domain-error';

/**
 * A refund on a payment whose Disputa is OPEN or UNDER_REVIEW (the money is
 * held for the issuer) or LOST (the issuer already took it back). Refunding
 * would return the same money twice. After WON the refund is allowed again.
 */
export class RefundBlockedByDisputeError extends DomainError {
  constructor(paymentId: string, disputeStatus: string) {
    const why =
      disputeStatus === 'LOST'
        ? 'its dispute was lost and the amount already went back to the issuer'
        : `its dispute is ${disputeStatus} and the amount is held until it is decided`;
    super(`Payment ${paymentId} cannot be refunded: ${why}`, 'PAYMENT_DISPUTED');
  }
}
