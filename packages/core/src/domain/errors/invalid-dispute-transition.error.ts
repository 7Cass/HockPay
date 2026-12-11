import { DomainError } from './domain-error';

/**
 * A Disputa asked to move where its lifecycle does not go: in practice, a
 * second outcome on a closed one. WON and LOST are final.
 */
export class InvalidDisputeTransitionError extends DomainError {
  constructor(id: string, from: string, to: string) {
    super(`Dispute ${id} cannot move from ${from} to ${to}`, 'INVALID_DISPUTE_TRANSITION');
  }
}
