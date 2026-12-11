import { DISPUTE_DECIDER, DisputeOutcome } from '../../domain/entities/dispute.entity';
import { PaymentObject } from '../../domain/entities/payment.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView } from '../services/dispute-view';
import { assertTestOnlySimulation } from '../services/live-environment-guard';
import { closeDispute, lockScopedDispute } from './dispute.helpers';

export interface ISimulateDisputeOutcomeInput {
  storeId: string;
  /** The caller's environment. The simulation only runs in TEST. */
  environment: Environment;
  disputeId: string;
  /** The routes say `win` and `lose`; the controller maps them. */
  outcome: DisputeOutcome;
  requestId?: string;
}

export interface ISimulateDisputeOutcomeOutput {
  dispute: DisputeView;
  payment: PaymentObject;
}

/**
 * Use Case: the TEST simulation decides a Disputa, `simulate/win` or
 * `simulate/lose`, from OPEN or UNDER_REVIEW. A closed one is
 * `INVALID_DISPUTE_TRANSITION` (409). The money and the event follow
 * `closeDispute`, the same path every decider takes.
 */
export class SimulateDisputeOutcomeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: ISimulateDisputeOutcomeInput): Promise<ISimulateDisputeOutcomeOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const dispute = await lockScopedDispute(repos, input);
      assertTestOnlySimulation(dispute.environment, input.environment);

      const result = await closeDispute(repos, {
        dispute,
        outcome: input.outcome,
        decision: { by: DISPUTE_DECIDER.SIMULATION },
        requestId: input.requestId,
      });

      return { dispute: result.dispute, payment: result.payment.toObject() };
    });
  }
}
