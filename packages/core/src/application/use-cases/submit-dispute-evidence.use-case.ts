import { DisputeEvidenceInput } from '../../domain/entities/dispute.entity';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView, emitDisputeEvent } from '../services/dispute-view';
import { lockScopedDispute, readDisputedPayment } from './dispute.helpers';

export interface ISubmitDisputeEvidenceInput {
  storeId: string;
  /** The caller's environment: a key only reaches Disputas of its own. */
  environment: Environment;
  disputeId: string;
  evidence: DisputeEvidenceInput;
  requestId?: string;
}

export interface ISubmitDisputeEvidenceOutput {
  dispute: DisputeView;
}

/**
 * Use Case: the merchant answers a Disputa with its Evidencia.
 *
 * Once and in time: OPEN -> UNDER_REVIEW before `respondBy`. Anything else,
 * including an OPEN one the DisputeJob has not lost yet, is
 * `DISPUTE_NOT_OPEN`. No
 * money moves. `dispute.evidence_submitted` goes to the outbox in the same
 * transaction. The API wraps `executeInTransaction` in the Idempotency-Key, so
 * a replay returns the stored answer instead of a 409.
 */
export class SubmitDisputeEvidenceUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: ISubmitDisputeEvidenceInput): Promise<ISubmitDisputeEvidenceOutput> {
    return this.unitOfWork.execute((repos) => this.executeInTransaction(input, repos));
  }

  async executeInTransaction(
    input: ISubmitDisputeEvidenceInput,
    repos: ITransactedRepositories,
  ): Promise<ISubmitDisputeEvidenceOutput> {
    const dispute = await lockScopedDispute(repos, input);

    dispute.submitEvidence(input.evidence);
    await repos.disputeRepository.update(dispute);

    const payment = await readDisputedPayment(repos, dispute);
    const view = await emitDisputeEvent(repos.outboxWriter, {
      eventType: 'dispute.evidence_submitted',
      dispute,
      payment,
      requestId: input.requestId,
    });

    return { dispute: view };
  }
}
