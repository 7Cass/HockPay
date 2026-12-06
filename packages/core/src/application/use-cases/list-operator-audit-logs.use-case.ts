import { OperatorAuditLogObject } from '../../domain/entities/operator-audit-log.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';

export interface IListOperatorAuditLogsInput {
  limit?: number;
  offset?: number;
  operatorId?: string;
}

export type IListOperatorAuditLogsOutput = OffsetPage<OperatorAuditLogObject>;

/**
 * Use Case: List Operator Audit Logs
 *
 * Reads the trail newest first. A trail that only exists in the database is a
 * log, not a trail -- this is what makes it visible on the operator surface.
 */
export class ListOperatorAuditLogsUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListOperatorAuditLogsInput = {}): Promise<IListOperatorAuditLogsOutput> {
    const { limit, offset } = clampOffsetPage(input);

    const [logs, total] = await this.unitOfWork.execute((repos) =>
      Promise.all([
        repos.operatorAuditLogRepository.list({
          limit,
          offset,
          operatorId: input.operatorId,
        }),
        repos.operatorAuditLogRepository.count({ operatorId: input.operatorId }),
      ]),
    );

    return {
      data: logs.map((log) => log.toObject()),
      total,
      limit,
      offset,
    };
  }
}
