import { DomainError } from './domain-error';

/**
 * Error thrown when a Suspicion is asked to move anywhere but
 * OPEN -> CONFIRMED | DISMISSED.
 *
 * In practice: a second decision on a resolved Suspicion. The verdict is
 * final; a wrong dismissal is corrected by acting on the store, not by
 * reopening (docs/adr/0011).
 */
export class InvalidSuspicionTransitionError extends DomainError {
  constructor(id: string, from: string, to: string) {
    super(`Suspicion ${id} cannot move from ${from} to ${to}`, 'INVALID_SUSPICION_TRANSITION');
  }
}
