import {
  CountOperatorAuditLogsQuery,
  IOperatorAuditLogRepository,
  ListOperatorAuditLogsQuery,
  OperatorAuditAction,
  OperatorAuditLog as DomainOperatorAuditLog,
  OperatorAuditState,
} from '@hockpay/core';
import {
  OperatorAuditLog as PrismaOperatorAuditLog,
  Prisma,
  PrismaClient,
} from '@hockpay/database';

/**
 * Append-only trail.
 *
 * There is no update and no delete here because the port has none: the only
 * way to change what the trail says is to append another line.
 */
export class OperatorAuditLogRepository implements IOperatorAuditLogRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async append(log: DomainOperatorAuditLog): Promise<void> {
    await this.prisma.operatorAuditLog.create({
      data: {
        id: log.id,
        operatorId: log.operatorId,
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        before: (log.before ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        after: (log.after ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        reason: log.reason,
        requestId: log.requestId,
        createdAt: log.createdAt,
      },
    });
  }

  async list(query: ListOperatorAuditLogsQuery): Promise<DomainOperatorAuditLog[]> {
    const rows = await this.prisma.operatorAuditLog.findMany({
      where: this.where(query),
      // O id desempata: com dois registros no mesmo milissegundo, so
      // createdAt deixa o banco escolher a ordem a cada query, e a paginacao
      // por offset repete ou pula um item entre paginas.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      skip: query.offset,
    });

    return rows.map((row) => this.toDomain(row));
  }

  async count(query: CountOperatorAuditLogsQuery): Promise<number> {
    return this.prisma.operatorAuditLog.count({ where: this.where(query) });
  }

  /** O mesmo filtro na pagina e na contagem: um total de outro filtro mente. */
  private where(query: CountOperatorAuditLogsQuery) {
    return query.operatorId ? { operatorId: query.operatorId } : undefined;
  }

  private toDomain(log: PrismaOperatorAuditLog): DomainOperatorAuditLog {
    return DomainOperatorAuditLog.reconstitute({
      id: log.id,
      operatorId: log.operatorId,
      action: log.action as OperatorAuditAction,
      targetType: log.targetType,
      targetId: log.targetId ?? undefined,
      before: (log.before as OperatorAuditState | null) ?? undefined,
      after: (log.after as OperatorAuditState | null) ?? undefined,
      reason: log.reason ?? undefined,
      requestId: log.requestId ?? undefined,
      createdAt: log.createdAt,
    });
  }
}
