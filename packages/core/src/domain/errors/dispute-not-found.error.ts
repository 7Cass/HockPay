import { DomainError } from './domain-error';

export class DisputeNotFoundError extends DomainError {
  constructor(id: string) {
    super(`Dispute ${id} not found`, 'DISPUTE_NOT_FOUND');
  }
}
