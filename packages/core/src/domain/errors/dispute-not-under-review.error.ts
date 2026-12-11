import { DomainError } from './domain-error';

/**
 * The desk deciding a Disputa that is not UNDER_REVIEW. An OPEN one still
 * belongs to the merchant, who has the whole Prazo de resposta to answer; a
 * closed one already has its outcome.
 */
export class DisputeNotUnderReviewError extends DomainError {
  constructor(id: string, status: string) {
    super(
      `Dispute ${id} is ${status}: the desk only decides a Dispute UNDER_REVIEW`,
      'DISPUTE_NOT_UNDER_REVIEW',
    );
  }
}
