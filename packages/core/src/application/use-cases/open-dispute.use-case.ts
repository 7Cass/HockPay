import { PaymentObject } from '../../domain/entities/payment.entity';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView } from '../services/dispute-view';
import { assertTestOnlySimulation } from '../services/live-environment-guard';
import { openDispute } from './dispute.helpers';

export interface IOpenDisputeInput {
  storeId: string;
  paymentId: string;
  /** A Motivo da Disputa; `fraudulent` when absent. */
  reason?: string;
  /** Environment of the caller (API key or session). Must be TEST. */
  callerEnvironment?: Environment;
  requestId?: string;
}

export interface IOpenDisputeOutput {
  dispute: DisputeView;
  payment: PaymentObject;
}

/**
 * Use Case: the TEST simulation opens a Disputa on a card payment
 * (`POST /payments/:id/simulate/dispute`, docs/adr/0015).
 *
 * Under the payment's row lock, so a refund and an opening on the same payment
 * run one after the other. The simulation only runs in TEST, with a key of
 * the payment's environment; what may be disputed and how the money moves is
 * `openDispute`, the same opening the issuer's scheduled Disputa takes
 * (`OpenScheduledDisputeUseCase`).
 */
export class OpenDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IOpenDisputeInput): Promise<IOpenDisputeOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const payment = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
        input.paymentId,
        input.storeId,
      );
      if (!payment) {
        throw new PaymentNotFoundError(input.paymentId);
      }
      assertTestOnlySimulation(payment.environment, input.callerEnvironment);

      const dispute = await openDispute(repos, payment, {
        reason: input.reason,
        requestId: input.requestId,
      });
      return { dispute, payment: payment.toObject() };
    });
  }
}
