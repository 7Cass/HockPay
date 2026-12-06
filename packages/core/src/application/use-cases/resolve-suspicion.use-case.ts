import {
  OPERATOR_AUDIT_ACTION,
  OperatorAuditLog,
} from '../../domain/entities/operator-audit-log.entity';
import {
  SUSPICION_STATUS,
  SuspicionObject,
  ResolvedSuspicionStatus,
} from '../../domain/entities/suspicion.entity';
import { InvalidSuspicionTransitionError } from '../../domain/errors/invalid-suspicion-transition.error';
import { OperatorDecisionReasonRequiredError } from '../../domain/errors/operator-decision-reason-required.error';
import { SuspicionNotFoundError } from '../../domain/errors/suspicion-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';

/**
 * The operator's verdicts, as the HTTP surface spells them. Each lands as a
 * resolved status: `confirmed` -> CONFIRMED, `dismissed` -> DISMISSED.
 */
export const SUSPICION_VERDICTS = ['confirmed', 'dismissed'] as const;

export type SuspicionVerdict = (typeof SUSPICION_VERDICTS)[number];

export interface IResolveSuspicionInput {
  operatorId: string;
  suspicionId: string;
  verdict: SuspicionVerdict;
  /** Required, but checked here, not at the edge: absent and blank get the same error. */
  reason?: string;
  requestId?: string;
}

export interface IResolveSuspicionOutput {
  suspicion: SuspicionObject;
}

const RESOLVED_STATUS: Record<SuspicionVerdict, ResolvedSuspicionStatus> = {
  confirmed: SUSPICION_STATUS.CONFIRMED,
  dismissed: SUSPICION_STATUS.DISMISSED,
};

const AUDIT_ACTION = {
  [SUSPICION_STATUS.CONFIRMED]: OPERATOR_AUDIT_ACTION.STORE_SUSPICION_CONFIRMED,
  [SUSPICION_STATUS.DISMISSED]: OPERATOR_AUDIT_ACTION.STORE_SUSPICION_DISMISSED,
} as const;

/**
 * Use Case: the desk confirms or dismisses a Suspicion.
 *
 * Only a verdict: confirming does not suspend the store nor touch money
 * (docs/adr/0011). The consequence, if any, is the operator using the powers
 * that already exist, each with its own reason and trail line.
 *
 * - `reason` is mandatory here, not in a DTO, like every desk decision.
 * - The resolution is conditional on OPEN and shares one transaction with the
 *   trail line (docs/adr/0002). A second decision is refused, even when two
 *   operators decide at once.
 * - The store's LIVE status is not consulted: a Suspicion stays resolvable
 *   after the store loses LIVE.
 */
export class ResolveSuspicionUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IResolveSuspicionInput): Promise<IResolveSuspicionOutput> {
    const reason = input.reason?.trim();

    if (!reason) {
      throw new OperatorDecisionReasonRequiredError(`suspicion ${input.verdict}`);
    }

    const status = RESOLVED_STATUS[input.verdict];

    return this.unitOfWork.execute(async (repos) => {
      const suspicion = await repos.suspicionRepository.findById(input.suspicionId);

      if (!suspicion) {
        throw new SuspicionNotFoundError(input.suspicionId);
      }

      suspicion.resolve(status, { reason, resolvedBy: input.operatorId });

      const resolved = await repos.suspicionRepository.resolve(suspicion);
      if (!resolved) {
        // Another decision landed between the read and the write.
        throw new InvalidSuspicionTransitionError(suspicion.id, SUSPICION_STATUS.OPEN, status);
      }

      await repos.operatorAuditLogRepository.append(
        OperatorAuditLog.record({
          operatorId: input.operatorId,
          action: AUDIT_ACTION[status],
          targetType: 'store',
          targetId: suspicion.storeId,
          // The trail's `verdict` is written as the resolved status.
          after: { suspicionId: suspicion.id, type: suspicion.type, verdict: status },
          reason,
          requestId: input.requestId,
        }),
      );

      return { suspicion: suspicion.toObject() };
    });
  }
}
