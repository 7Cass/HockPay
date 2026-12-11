import {
  DISPUTE_DEADLINE_REASON,
  DISPUTE_DECIDER,
  DISPUTE_STATUS,
} from '../../domain/entities/dispute.entity';
import { DisputeNotFoundError } from '../../domain/errors/dispute-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { closeDispute } from './dispute.helpers';

export interface ILoseOverdueDisputeInput {
  disputeId: string;
  requestId?: string;
  /** Defaults to now. */
  now?: Date;
}

export type LoseOverdueDisputeOutput =
  /** The Disputa closed as LOST, by the system. */
  | { outcome: 'lost' }
  /** Not OPEN or not past its deadline any more: answered, or closed by another run. */
  | { outcome: 'not_overdue' };

/**
 * Use Case: an OPEN Disputa past its Prazo de resposta is lost (docs/adr/0015).
 * The worker's `DisputeJob` calls it, in TEST and LIVE, without the LIVE
 * enablement gate. Under the Disputa's row lock it re-checks the deadline and
 * closes through `closeDispute`, the path every decider takes, with the
 * system as the author and `DISPUTE_DEADLINE_REASON` as the reason. An
 * UNDER_REVIEW Disputa is the desk's to decide and is never touched here.
 */
export class LoseOverdueDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: ILoseOverdueDisputeInput): Promise<LoseOverdueDisputeOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const dispute = await repos.disputeRepository.findByIdForUpdate(input.disputeId);
      if (!dispute) {
        throw new DisputeNotFoundError(input.disputeId);
      }
      if (!dispute.isOverdue(input.now ?? new Date())) {
        return { outcome: 'not_overdue' };
      }

      await closeDispute(repos, {
        dispute,
        outcome: DISPUTE_STATUS.LOST,
        decision: { by: DISPUTE_DECIDER.SYSTEM, reason: DISPUTE_DEADLINE_REASON },
        requestId: input.requestId,
      });
      return { outcome: 'lost' };
    });
  }
}
