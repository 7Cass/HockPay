import {
  DISPUTE_DECIDER,
  DISPUTE_STATUS,
  DisputeOutcome,
} from '../../domain/entities/dispute.entity';
import {
  OPERATOR_AUDIT_ACTION,
  OperatorAuditLog,
} from '../../domain/entities/operator-audit-log.entity';
import { PaymentObject } from '../../domain/entities/payment.entity';
import { DisputeNotFoundError } from '../../domain/errors/dispute-not-found.error';
import { DisputeNotUnderReviewError } from '../../domain/errors/dispute-not-under-review.error';
import { LiveEnvironmentNotAllowedError } from '../../domain/errors/live-environment-not-allowed.error';
import { OperatorDecisionReasonRequiredError } from '../../domain/errors/operator-decision-reason-required.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView } from '../services/dispute-view';
import { closeDispute } from './dispute.helpers';

export interface IDecideDisputeInput {
  operatorId: string;
  disputeId: string;
  outcome: DisputeOutcome;
  environment: Environment;
  reason?: string;
  requestId?: string;
}

export interface IDecideDisputeOutput {
  dispute: DisputeView;
  payment: PaymentObject;
}

const AUDIT_ACTION = {
  [DISPUTE_STATUS.WON]: OPERATOR_AUDIT_ACTION.STORE_DISPUTE_WON,
  [DISPUTE_STATUS.LOST]: OPERATOR_AUDIT_ACTION.STORE_DISPUTE_LOST,
} as const;

/**
 * Use Case: the desk decides a Disputa, WON or LOST, with a reason.
 *
 * - `reason` is mandatory here, not in a DTO, like every desk decision: absent
 *   and blank get the same 422.
 * - Only UNDER_REVIEW. An OPEN Disputa still belongs to the merchant, who has
 *   the whole Prazo de resposta; a closed one has its outcome. Both are
 *   `DISPUTE_NOT_UNDER_REVIEW` (409). The entity lets every decider close from
 *   OPEN, because the deadline and the simulation do; the rule of the desk
 *   lives here.
 * - `environment` is a confirmation, as in the desk's refund: the Disputa
 *   knows its ledger, and a desk that says otherwise is refused instead of
 *   followed.
 * - The money and the event follow `closeDispute`, the same path the
 *   simulation and the deadline take, and the trail line is written in the
 *   same transaction (docs/adr/0002), read under the Disputa's row lock.
 */
export class DecideDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IDecideDisputeInput): Promise<IDecideDisputeOutput> {
    const reason = input.reason?.trim();

    if (!reason) {
      throw new OperatorDecisionReasonRequiredError(`dispute ${input.outcome}`);
    }

    return this.unitOfWork.execute(async (repos) => {
      const dispute = await repos.disputeRepository.findByIdForUpdate(input.disputeId);
      if (!dispute) {
        throw new DisputeNotFoundError(input.disputeId);
      }
      if (input.environment !== dispute.environment) {
        throw new LiveEnvironmentNotAllowedError();
      }
      if (dispute.status !== DISPUTE_STATUS.UNDER_REVIEW) {
        throw new DisputeNotUnderReviewError(dispute.id, dispute.status);
      }
      const before = { disputeStatus: dispute.status };

      const result = await closeDispute(repos, {
        dispute,
        outcome: input.outcome,
        decision: { by: DISPUTE_DECIDER.OPERATOR, operatorId: input.operatorId, reason },
        requestId: input.requestId,
      });

      await repos.operatorAuditLogRepository.append(
        OperatorAuditLog.record({
          operatorId: input.operatorId,
          action: AUDIT_ACTION[input.outcome],
          targetType: 'store',
          targetId: dispute.storeId,
          before,
          after: {
            disputeId: dispute.id,
            paymentId: dispute.paymentId,
            environment: dispute.environment,
            disputeStatus: dispute.status,
            amount: dispute.amount,
          },
          reason,
          requestId: input.requestId,
        }),
      );

      return { dispute: result.dispute, payment: result.payment.toObject() };
    });
  }
}
