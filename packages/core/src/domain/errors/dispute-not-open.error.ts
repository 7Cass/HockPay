import { DomainError } from './domain-error';

/**
 * Evidencia on a Disputa that is not OPEN, or OPEN past its Prazo de
 * resposta. The merchant answers once and in time: after the answer the
 * Disputa is UNDER_REVIEW, after the deadline it is lost, and after the
 * outcome it is closed.
 */
export class DisputeNotOpenError extends DomainError {
  constructor(id: string, status: string, respondBy?: Date) {
    super(
      respondBy
        ? `Dispute ${id} passed its response deadline (${respondBy.toISOString()}): evidence is no longer accepted`
        : `Dispute ${id} is ${status}: evidence is only accepted while it is OPEN`,
      'DISPUTE_NOT_OPEN',
    );
  }
}
