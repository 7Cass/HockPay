import { PaymentAlreadyDisputedError } from '../../domain/errors/payment-already-disputed.error';
import { PaymentNotDisputableError } from '../../domain/errors/payment-not-disputable.error';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { openDispute } from './dispute.helpers';

export interface IOpenScheduledDisputeInput {
  storeId: string;
  paymentId: string;
  requestId?: string;
  /** Defaults to now. */
  now?: Date;
}

export type OpenScheduledDisputeOutput =
  /** The Disputa opened and the marker was cleared. */
  | { outcome: 'opened'; disputeId: string }
  /** The payment could no longer be disputed; only the marker was cleared. */
  | { outcome: 'cleared'; reason: string }
  /** The marker is gone or not due yet: another run got here first. */
  | { outcome: 'not_due' };

/**
 * Use Case: the issuer opens the Disputa the Cartao de teste scheduled
 * (`disputeScheduledAt`, docs/adr/0015). The worker's `DisputeJob` calls it,
 * in TEST and LIVE, without the LIVE enablement gate: the store already sold
 * with that card, and the contest is the issuer's, not a caller's.
 *
 * Under the payment's row lock it re-checks the marker, clears it and opens
 * the Disputa through `openDispute`, the same opening the simulation does,
 * with `fraudulent` and without the simulation's TEST-only rule. A payment
 * that can no longer be disputed -- fully refunded, or already disputed by the
 * simulation -- only loses the marker.
 */
export class OpenScheduledDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IOpenScheduledDisputeInput): Promise<OpenScheduledDisputeOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const payment = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
        input.paymentId,
        input.storeId,
      );
      if (!payment) {
        throw new PaymentNotFoundError(input.paymentId);
      }
      if (!payment.isDisputeDue(input.now ?? new Date())) {
        return { outcome: 'not_due' };
      }

      payment.clearScheduledDispute();
      await repos.paymentRepository.update(payment);

      try {
        const dispute = await openDispute(repos, payment, { requestId: input.requestId });
        return { outcome: 'opened', disputeId: dispute.id };
      } catch (error) {
        // Both are refused before anything is written, so the transaction
        // still commits the cleared marker.
        if (
          error instanceof PaymentNotDisputableError ||
          error instanceof PaymentAlreadyDisputedError
        ) {
          return { outcome: 'cleared', reason: error.message };
        }
        throw error;
      }
    });
  }
}
