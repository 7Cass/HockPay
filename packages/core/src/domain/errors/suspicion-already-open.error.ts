import { DomainError } from './domain-error';

/**
 * Error thrown by `ISuspicionRepository.create` when the store already has an
 * OPEN Suspicion of that type.
 *
 * In practice: two sweeps raced past `findOpen` and the second write hit the
 * database's "at most one OPEN per store and type". For the sweep it is not a
 * failure: the Suspicion it wanted to raise is already open.
 */
export class SuspicionAlreadyOpenError extends DomainError {
  constructor(storeId: string, type: string) {
    super(`Store ${storeId} already has an open ${type} Suspicion`, 'SUSPICION_ALREADY_OPEN');
  }
}
