import { DomainError } from './domain-error';

/**
 * Evidencia on a Disputa that is not OPEN. The merchant answers once: after
 * the answer the Disputa is UNDER_REVIEW, and after the outcome it is closed.
 */
export class DisputeNotOpenError extends DomainError {
  constructor(id: string, status: string) {
    super(
      `Dispute ${id} is ${status}: evidence is only accepted while it is OPEN`,
      'DISPUTE_NOT_OPEN',
    );
  }
}
