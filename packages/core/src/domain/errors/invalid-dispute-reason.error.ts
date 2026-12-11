import { DomainError } from './domain-error';

/** A Motivo da Disputa outside the closed set. */
export class InvalidDisputeReasonError extends DomainError {
  constructor(reason: string) {
    super(
      `Unknown dispute reason "${reason}". Use fraudulent, product_not_received, product_unacceptable or duplicate.`,
      'INVALID_DISPUTE_REASON',
    );
  }
}
