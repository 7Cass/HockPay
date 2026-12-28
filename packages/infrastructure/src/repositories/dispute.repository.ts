import {
  DeskDisputeFilter,
  Dispute as DomainDispute,
  DisputeListFilter,
  DisputeScope,
  HeldDisputesSummary,
  IDisputeRepository,
  PaymentAlreadyDisputedError,
  TimeRange,
} from '@hockpay/core';
import { Dispute as PrismaDispute, Prisma, PrismaClient } from '@hockpay/database';
import {
  toDomainDisputeDecider,
  toDomainDisputeReason,
  toDomainDisputeStatus,
  toDomainEnvironment,
} from './prisma-mapping';

type DisputeLockRow = { id: string };

/**
 * Disputas de cartao (docs/adr/0015).
 *
 * The Evidencia and the decision are flat nullable columns, read back as the
 * nested objects of the domain. "One Disputa per payment" is the unique index
 * on `payment_id`; `create` turns its violation into
 * `PaymentAlreadyDisputedError`, so a race the payment lock missed is still a
 * 409 and not a 500.
 */
export class DisputeRepository implements IDisputeRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async create(dispute: DomainDispute): Promise<void> {
    try {
      await this.prisma.dispute.create({ data: { ...this.toRow(dispute), id: dispute.id } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new PaymentAlreadyDisputedError(dispute.paymentId);
      }
      throw error;
    }
  }

  async update(dispute: DomainDispute): Promise<void> {
    await this.prisma.dispute.update({ where: { id: dispute.id }, data: this.toRow(dispute) });
  }

  async findById(id: string): Promise<DomainDispute | null> {
    const row = await this.prisma.dispute.findUnique({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async findByIdForUpdate(id: string): Promise<DomainDispute | null> {
    const rows = await this.prisma.$queryRaw<DisputeLockRow[]>`
      SELECT id
      FROM disputes
      WHERE id = ${id}
      FOR UPDATE
    `;
    return rows[0] ? this.findById(rows[0].id) : null;
  }

  async findByPaymentId(paymentId: string): Promise<DomainDispute | null> {
    const row = await this.prisma.dispute.findUnique({ where: { paymentId } });
    return row ? this.toDomain(row) : null;
  }

  async list(
    filter: DisputeListFilter & { limit: number; offset: number },
  ): Promise<DomainDispute[]> {
    const rows = await this.prisma.dispute.findMany({
      where: this.where(filter),
      // O id desempata: sem ele a paginacao por offset repete ou pula uma
      // Disputa quando duas nascem no mesmo milissegundo.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
      skip: filter.offset,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async count(filter: DisputeListFilter): Promise<number> {
    return this.prisma.dispute.count({ where: this.where(filter) });
  }

  async findOverdueOpen(now: Date, take: number): Promise<Array<{ id: string }>> {
    // Index disputes(status, respond_by).
    return this.prisma.dispute.findMany({
      where: { status: 'OPEN', respondBy: { lte: now } },
      select: { id: true },
      orderBy: [{ respondBy: 'asc' }, { id: 'asc' }],
      take,
    });
  }

  async summarizeHeld(scope: DisputeScope): Promise<HeldDisputesSummary> {
    const held = await this.prisma.dispute.aggregate({
      where: {
        storeId: scope.storeId,
        environment: scope.environment,
        status: { in: ['OPEN', 'UNDER_REVIEW'] },
      },
      _count: { _all: true },
      _sum: { amount: true },
    });
    return { heldCount: held._count._all, heldAmount: held._sum.amount ?? 0 };
  }

  async listAcrossStores(
    filter: DeskDisputeFilter & { limit: number; offset: number },
  ): Promise<DomainDispute[]> {
    const rows = await this.prisma.dispute.findMany({
      where: this.deskWhere(filter),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
      skip: filter.offset,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async countAcrossStores(filter: DeskDisputeFilter): Promise<number> {
    return this.prisma.dispute.count({ where: this.deskWhere(filter) });
  }

  /** Ordena por (createdAt, id) para a evidencia da Suspeita sair estavel. */
  async liveDisputedPaymentIdsBetween(storeId: string, range: TimeRange): Promise<string[]> {
    const rows = await this.prisma.dispute.findMany({
      where: this.liveOpenedWhere(storeId, range),
      select: { paymentId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => row.paymentId);
  }

  async liveOpenedCountBetween(storeId: string, range: TimeRange): Promise<number> {
    return this.prisma.dispute.count({ where: this.liveOpenedWhere(storeId, range) });
  }

  /**
   * LIVE, pela abertura em `[from, to)`, qualquer status. No indice
   * (loja, ambiente, createdAt).
   */
  private liveOpenedWhere(storeId: string, range: TimeRange): Prisma.DisputeWhereInput {
    return {
      storeId,
      environment: 'LIVE',
      createdAt: { gte: range.from, lt: range.to },
    };
  }

  /** A fila da mesa: cada campo do filtro so entra quando vem. */
  private deskWhere(filter: DeskDisputeFilter): Prisma.DisputeWhereInput {
    return {
      ...(filter.storeId ? { storeId: filter.storeId } : {}),
      ...(filter.environment ? { environment: filter.environment } : {}),
      ...(filter.statuses?.length ? { status: { in: filter.statuses } } : {}),
    };
  }

  private where(filter: DisputeListFilter): Prisma.DisputeWhereInput {
    return {
      storeId: filter.storeId,
      environment: filter.environment,
      ...(filter.status ? { status: filter.status } : {}),
    };
  }

  private toRow(dispute: DomainDispute) {
    const { evidence, decision } = dispute;
    return {
      storeId: dispute.storeId,
      environment: dispute.environment,
      paymentId: dispute.paymentId,
      status: dispute.status,
      reason: dispute.reason,
      amount: dispute.amount,
      fee: dispute.fee,
      currency: dispute.currency,
      respondBy: dispute.respondBy,
      evidenceText: evidence?.text ?? null,
      evidenceTrackingCode: evidence?.trackingCode ?? null,
      evidenceDeliveredAt: evidence?.deliveredAt ?? null,
      evidenceOrderUrl: evidence?.orderUrl ?? null,
      evidenceSubmittedAt: evidence?.submittedAt ?? null,
      decidedBy: decision?.by ?? null,
      decidedByOperatorId: decision?.operatorId ?? null,
      decisionReason: decision?.reason ?? null,
      decidedAt: decision?.decidedAt ?? null,
      closedAt: dispute.closedAt,
      createdAt: dispute.openedAt,
      updatedAt: dispute.updatedAt,
    };
  }

  private toDomain(row: PrismaDispute): DomainDispute {
    return DomainDispute.reconstitute({
      id: row.id,
      storeId: row.storeId,
      environment: toDomainEnvironment(row.environment),
      paymentId: row.paymentId,
      status: toDomainDisputeStatus(row.status),
      reason: toDomainDisputeReason(row.reason),
      amount: row.amount,
      fee: row.fee,
      currency: row.currency,
      respondBy: row.respondBy,
      evidence:
        row.evidenceText !== null && row.evidenceSubmittedAt !== null
          ? {
              text: row.evidenceText,
              trackingCode: row.evidenceTrackingCode,
              deliveredAt: row.evidenceDeliveredAt,
              orderUrl: row.evidenceOrderUrl,
              submittedAt: row.evidenceSubmittedAt,
            }
          : null,
      decision:
        row.decidedBy !== null && row.decidedAt !== null
          ? {
              by: toDomainDisputeDecider(row.decidedBy),
              operatorId: row.decidedByOperatorId,
              reason: row.decisionReason,
              decidedAt: row.decidedAt,
            }
          : null,
      openedAt: row.createdAt,
      closedAt: row.closedAt,
      updatedAt: row.updatedAt,
    });
  }
}
