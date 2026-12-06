import { DomainError } from './domain-error';

export class SuspicionNotFoundError extends DomainError {
  constructor(id: string) {
    super(`Suspicion ${id} not found`, 'SUSPICION_NOT_FOUND');
  }
}
