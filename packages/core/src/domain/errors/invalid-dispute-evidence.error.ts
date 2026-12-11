import { DomainError } from './domain-error';

export class InvalidDisputeEvidenceError extends DomainError {
  constructor(message: string) {
    super(message, 'INVALID_DISPUTE_EVIDENCE');
  }
}
