import {
  IPaymentRepository,
  ListPaymentsOptions,
  ListPaymentsResult,
  Payment as DomainPayment,
  PaymentProps,
  PaymentStatus,
  RefundStatus,
  Environment,
  LineItemObject,
  CardAttemptCount,
  LiveCardAttempts,
  LivePaidSummary,
  PaymentCard,
  PaymentMethod,
  LiveVolume,
  TimeRange,
  SettlementCursor,
  ReleasingSum,
} from '@hockpay/core';
import { PrismaClient, Prisma } from '@hockpay/database';
import {
  fromPrismaJsonObject,
  toDomainCardBrand,
  toDomainDisputeReason,
  toDomainDisputeStatus,
  toDomainEnvironment,
  toDomainPaymentMethod,
  toDomainPaymentStatus,
  toDomainPixChargeStatus,
  toOptionalPrismaJson,
} from './prisma-mapping';
import { utcTimestamp } from '../sql/utc-timestamp';

type PaymentLockRow = {
  id: string;
};

/** As somas de int4 chegam como `bigint`, e nulas sem linha nenhuma. */
type ReleasingSumRow = {
  earliest: Date | null;
  amount: bigint | null;
  fee: bigint | null;
  refundedAmount: bigint | null;
  refundedFee: bigint | null;
};

const paymentInclude = {
  pixCharge: true,
  items: { orderBy: { createdAt: 'asc' } },
  // O resumo da Disputa que o pagamento carrega nas respostas e nos webhooks.
  dispute: { select: { id: true, status: true, reason: true, amount: true } },
} as const satisfies Prisma.PaymentInclude;

type PaymentWithRelations = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

/**
 * Shared implementation of IPaymentRepository using Prisma.
 *
 * This repository can be used by both API and Worker apps.
 * Each app provides its own PrismaClient instance.
 */
export class PaymentRepository implements IPaymentRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(payment: DomainPayment): Promise<void> {
    await this.prisma.payment.create({
      data: {
        id: payment.id,
        storeId: payment.storeId,
        customerId: payment.customerId ?? null,
        pixChargeId: payment.pixChargeId ?? null,
        externalId: payment.externalId,
        amount: payment.amount,
        fee: payment.fee,
        netAmount: payment.netAmount,
        releaseDays: payment.releaseDays ?? null,
        currency: payment.currency,
        description: payment.description,
        payerName: payment.payerName,
        payerDocument: payment.payerDocument,
        payerEmail: payment.payerEmail,
        status: payment.status,
        environment: payment.environment,
        paymentMethod: payment.paymentMethod,
        paymentDetails: toOptionalPrismaJson(payment.paymentDetails),
        acquirerId: payment.acquirerId,
        totalRefunded: payment.totalRefunded,
        cardBrand: payment.card?.brand ?? null,
        cardLast4: payment.card?.last4 ?? null,
        cardExpMonth: payment.card?.expMonth ?? null,
        cardExpYear: payment.card?.expYear ?? null,
        expiresAt: payment.expiresAt ?? null,
        paidAt: payment.paidAt,
        expectedReleaseAt: payment.expectedReleaseAt ?? null,
        releasedAt: payment.releasedAt,
        failedReason: payment.failedReason,
        failedAt: payment.failedAt ?? null,
        checkoutSessionId: payment.checkoutSessionId ?? null,
        disputeScheduledAt: payment.disputeScheduledAt ?? null,
        metadata: toOptionalPrismaJson(payment.metadata),
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
      },
    });
  }

  async saveItems(paymentId: string, items: LineItemObject[]): Promise<void> {
    if (items.length === 0) return;
    await this.prisma.paymentItem.createMany({
      data: items.map((item) => ({
        id: item.id ?? crypto.randomUUID(),
        paymentId,
        productId: item.productId ?? null,
        productExternalId: item.productExternalId ?? null,
        name: item.name,
        description: item.description ?? null,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
        imageUrl: item.imageUrl ?? null,
        metadata: toOptionalPrismaJson(item.metadata),
        createdAt: item.createdAt ?? new Date(),
        updatedAt: item.updatedAt ?? new Date(),
      })),
    });
  }

  async findById(id: string): Promise<DomainPayment | null> {
    const prismaPayment = await this.prisma.payment.findUnique({
      where: { id },
      include: this.includePixCharge(),
    });

    if (!prismaPayment) {
      return null;
    }

    return this.toDomain(prismaPayment);
  }

  async findByIdForUpdate(id: string): Promise<DomainPayment | null> {
    const rows = await this.prisma.$queryRaw<PaymentLockRow[]>`
      SELECT id
      FROM payments
      WHERE id = ${id}
      FOR UPDATE
    `;

    const row = rows[0];
    return row ? this.findById(row.id) : null;
  }

  async findByIdsAndStoreId(ids: string[], storeId: string): Promise<DomainPayment[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.payment.findMany({
      where: {
        id: { in: ids },
        storeId,
      },
      include: this.includePixCharge(),
    });
    return rows.map((row) => this.toDomain(row));
  }

  async findByIdAndStoreId(id: string, storeId: string): Promise<DomainPayment | null> {
    const prismaPayment = await this.prisma.payment.findFirst({
      where: {
        id,
        storeId,
      },
      include: this.includePixCharge(),
    });

    if (!prismaPayment) {
      return null;
    }

    return this.toDomain(prismaPayment);
  }

  async findByIdAndStoreIdForUpdate(id: string, storeId: string): Promise<DomainPayment | null> {
    const rows = await this.prisma.$queryRaw<PaymentLockRow[]>`
      SELECT id
      FROM payments
      WHERE id = ${id}
        AND store_id = ${storeId}
      FOR UPDATE
    `;

    const row = rows[0];
    return row ? this.findByIdAndStoreId(row.id, storeId) : null;
  }

  async findByPixTxId(pixTxId: string): Promise<DomainPayment | null> {
    const prismaPayment = await this.prisma.payment.findFirst({
      where: {
        pixCharge: { pixTxId },
      },
      include: this.includePixCharge(),
    });

    if (!prismaPayment) {
      return null;
    }

    return this.toDomain(prismaPayment);
  }
  async list(options: ListPaymentsOptions): Promise<ListPaymentsResult> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.PaymentWhereInput = {
      storeId: options.storeId,
      environment: options.environment,
    };

    if (options.status) {
      where.status = options.status;
    }

    if (options.customerId) {
      where.customerId = options.customerId;
    }

    if (options.externalId) {
      where.externalId = options.externalId;
    }

    if (options.startDate || options.endDate) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (options.startDate) {
        createdAt.gte = options.startDate;
      }
      if (options.endDate) {
        createdAt.lte = options.endDate;
      }
      where.createdAt = createdAt;
    }

    const [prismaPayments, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: this.includePixCharge(),
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payment.count({ where }),
    ]);

    const payments = prismaPayments.map((p) => this.toDomain(p));

    return {
      payments,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findByPixChargeIdAndStoreId(
    pixChargeId: string,
    storeId: string,
  ): Promise<DomainPayment[]> {
    const prismaPayments = await this.prisma.payment.findMany({
      where: {
        pixChargeId,
        storeId,
      },
      include: this.includePixCharge(),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return prismaPayments.map((p) => this.toDomain(p));
  }

  async listByPixChargeIdsAndStoreId(
    pixChargeIds: string[],
    storeId: string,
  ): Promise<DomainPayment[]> {
    const uniquePixChargeIds = [...new Set(pixChargeIds)].filter(Boolean);
    if (uniquePixChargeIds.length === 0) return [];

    const prismaPayments = await this.prisma.payment.findMany({
      where: {
        pixChargeId: { in: uniquePixChargeIds },
        storeId,
      },
      include: this.includePixCharge(),
      orderBy: [{ pixChargeId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    return prismaPayments.map((p) => this.toDomain(p));
  }

  async update(payment: DomainPayment): Promise<void> {
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: payment.status,
        paidAt: payment.paidAt,
        expectedReleaseAt: payment.expectedReleaseAt ?? null,
        releasedAt: payment.releasedAt,
        failedReason: payment.failedReason,
        failedAt: payment.failedAt,
        totalRefunded: payment.totalRefunded,
        payerName: payment.payerName,
        payerDocument: payment.payerDocument,
        payerEmail: payment.payerEmail,
        disputeScheduledAt: payment.disputeScheduledAt ?? null,
        updatedAt: payment.updatedAt,
      },
    });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.payment.delete({
      where: { id },
    });
  }

  async externalIdExists(
    externalId: string,
    storeId: string,
    environment: Environment,
  ): Promise<boolean> {
    const count = await this.prisma.payment.count({
      where: {
        externalId,
        storeId,
        environment,
      },
    });

    return count > 0;
  }

  async findConfirmedForSettlement(
    storeId: string,
    now: Date,
    take: number,
    after?: SettlementCursor,
  ): Promise<SettlementCursor[]> {
    const rows = await this.prisma.payment.findMany({
      where: {
        storeId,
        status: PaymentStatus.CONFIRMED,
        expectedReleaseAt: { lte: now },
        ...(after
          ? {
              OR: [
                { expectedReleaseAt: { gt: after.expectedReleaseAt } },
                { expectedReleaseAt: after.expectedReleaseAt, id: { gt: after.id } },
              ],
            }
          : {}),
      },
      select: { id: true, expectedReleaseAt: true },
      orderBy: [{ expectedReleaseAt: 'asc' }, { id: 'asc' }],
      take,
    });

    // O filtro `lte` ja exclui a data nula; o laco so estreita o tipo.
    return rows.flatMap(({ id, expectedReleaseAt }) =>
      expectedReleaseAt ? [{ id, expectedReleaseAt }] : [],
    );
  }

  async findEarliestExpectedRelease(
    storeId: string,
    environment: Environment,
  ): Promise<Date | null> {
    const row = await this.prisma.payment.findFirst({
      where: {
        storeId,
        environment,
        status: PaymentStatus.CONFIRMED,
        expectedReleaseAt: { not: null },
      },
      select: { expectedReleaseAt: true },
      orderBy: { expectedReleaseAt: 'asc' },
    });

    return row?.expectedReleaseAt ?? null;
  }

  async sumConfirmedReleasingBefore(
    storeId: string,
    environment: Environment,
    before: Date,
  ): Promise<ReleasingSum | null> {
    // Uma consulta so, para os pagamentos e os estornos deles serem do mesmo
    // instante: um estorno entre duas leituras sairia descontado pela metade.
    const [row] = await this.prisma.$queryRaw<ReleasingSumRow[]>`
      WITH releasing AS (
        SELECT id, amount, fee, expected_release_at
        FROM payments
        WHERE store_id = ${storeId}
          AND environment = ${environment}::"Environment"
          AND status = ${PaymentStatus.CONFIRMED}::"PaymentStatus"
          AND expected_release_at < ${utcTimestamp(before)}
      ),
      refunded AS (
        SELECT SUM(r.amount) AS amount, SUM(r.fee_refunded) AS fee
        FROM refunds r
        JOIN releasing p ON p.id = r.payment_id
        WHERE r.status = ${RefundStatus.PROCESSED}::"RefundStatus"
      )
      SELECT
        MIN(expected_release_at) AS "earliest",
        SUM(amount) AS "amount",
        SUM(fee) AS "fee",
        (SELECT amount FROM refunded) AS "refundedAmount",
        (SELECT fee FROM refunded) AS "refundedFee"
      FROM releasing
    `;

    // Agregacao sem linha nenhuma ainda devolve uma, toda nula.
    if (!row?.earliest) return null;

    return {
      earliest: row.earliest,
      amount: Number(row.amount),
      fee: Number(row.fee),
      refundedAmount: Number(row.refundedAmount ?? 0),
      refundedFee: Number(row.refundedFee ?? 0),
    };
  }

  async findPendingExpired(
    now: Date,
    take: number,
  ): Promise<Array<{ id: string; storeId: string }>> {
    return this.prisma.payment.findMany({
      where: {
        status: PaymentStatus.PENDING,
        expiresAt: { lt: now },
      },
      select: { id: true, storeId: true },
      take,
    });
  }

  /**
   * Pelo ORM, e nao por SQL cru: o Prisma grava e compara `paid_at` em UTC, e
   * SQL cru com `Date` dependeria do timezone da sessao (ver utc-timestamp.ts).
   * Ordena por (paidAt, id) para a evidencia sair estavel.
   */
  async findDueScheduledDisputes(
    now: Date,
    take: number,
  ): Promise<Array<{ id: string; storeId: string }>> {
    return this.prisma.payment.findMany({
      where: { disputeScheduledAt: { lte: now } },
      select: { id: true, storeId: true },
      orderBy: [{ disputeScheduledAt: 'asc' }, { id: 'asc' }],
      take,
    });
  }

  async liveVolumeBetween(storeId: string, range: TimeRange): Promise<LiveVolume> {
    const rows = await this.prisma.payment.findMany({
      where: this.livePaidWhere(storeId, range),
      select: { id: true, amount: true },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
    });

    return {
      total: rows.reduce((sum, row) => sum + row.amount, 0),
      paymentIds: rows.map((row) => row.id),
    };
  }

  async livePaidSummaryBetween(storeId: string, range: TimeRange): Promise<LivePaidSummary> {
    const result = await this.prisma.payment.aggregate({
      where: this.livePaidWhere(storeId, range),
      _sum: { amount: true },
      _count: { _all: true },
    });

    return { total: result._sum.amount ?? 0, count: result._count._all };
  }

  async liveLargestPaidBetween(storeId: string, range: TimeRange): Promise<number> {
    const result = await this.prisma.payment.aggregate({
      where: this.livePaidWhere(storeId, range),
      _max: { amount: true },
    });

    return result._max.amount ?? 0;
  }

  async livePaidIdsAtLeast(
    storeId: string,
    range: TimeRange,
    minAmount: number,
  ): Promise<string[]> {
    const rows = await this.prisma.payment.findMany({
      where: { ...this.livePaidWhere(storeId, range), amount: { gte: minAmount } },
      select: { id: true },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map((row) => row.id);
  }

  /** Ordena por (createdAt, id) para a evidencia sair estavel. */
  async liveCreatedIdsBetween(storeId: string, range: TimeRange): Promise<string[]> {
    const rows = await this.prisma.payment.findMany({
      where: this.liveCreatedWhere(storeId, range),
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map((row) => row.id);
  }

  async liveCreatedCountBetween(storeId: string, range: TimeRange): Promise<number> {
    return this.prisma.payment.count({ where: this.liveCreatedWhere(storeId, range) });
  }

  /** Ordena as Recusas por (createdAt, id) para a evidencia sair estavel. */
  async liveCardAttemptsBetween(storeId: string, range: TimeRange): Promise<LiveCardAttempts> {
    const where = this.liveCardWhere(storeId, range);
    const attempts = await this.prisma.payment.count({ where });
    const declined = await this.prisma.payment.findMany({
      where: { ...where, status: PaymentStatus.FAILED },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return { attempts, declinedIds: declined.map((row) => row.id) };
  }

  async liveCardAttemptSummaryBetween(
    storeId: string,
    range: TimeRange,
  ): Promise<CardAttemptCount> {
    const where = this.liveCardWhere(storeId, range);
    const attempts = await this.prisma.payment.count({ where });
    const declined = await this.prisma.payment.count({
      where: { ...where, status: PaymentStatus.FAILED },
    });

    return { attempts, declined };
  }

  async liveCardSalesCountBetween(storeId: string, range: TimeRange): Promise<number> {
    return this.prisma.payment.count({
      where: { ...this.livePaidWhere(storeId, range), paymentMethod: PaymentMethod.CREDIT_CARD },
    });
  }

  /** LIVE, por `paidAt` em `[from, to)`, qualquer status. */
  private livePaidWhere(storeId: string, range: TimeRange): Prisma.PaymentWhereInput {
    return {
      storeId,
      environment: Environment.LIVE,
      paidAt: { gte: range.from, lt: range.to },
    };
  }

  /**
   * LIVE, por `createdAt` em `[from, to)`, qualquer status: pendente, pago,
   * expirado ou falho. Usa o indice (loja, ambiente, createdAt).
   */
  private liveCreatedWhere(storeId: string, range: TimeRange): Prisma.PaymentWhereInput {
    return {
      storeId,
      environment: Environment.LIVE,
      createdAt: { gte: range.from, lt: range.to },
    };
  }

  /**
   * Os cartoes de credito de `liveCreatedWhere`, em qualquer status: a
   * tentativa da Taxa de Recusa. O Pix fica fora, falho ou expirado. No mesmo
   * indice (loja, ambiente, createdAt).
   */
  private liveCardWhere(storeId: string, range: TimeRange): Prisma.PaymentWhereInput {
    return { ...this.liveCreatedWhere(storeId, range), paymentMethod: PaymentMethod.CREDIT_CARD };
  }

  private includePixCharge() {
    return paymentInclude;
  }

  private toDomain(prismaPayment: PaymentWithRelations): DomainPayment {
    const props: PaymentProps = {
      id: prismaPayment.id,
      storeId: prismaPayment.storeId,
      customerId: prismaPayment.customerId ?? undefined,
      pixChargeId: prismaPayment.pixChargeId ?? undefined,
      externalId: prismaPayment.externalId ?? undefined,
      amount: prismaPayment.amount,
      fee: prismaPayment.fee,
      netAmount: prismaPayment.netAmount,
      releaseDays: prismaPayment.releaseDays,
      currency: prismaPayment.currency,
      description: prismaPayment.description ?? undefined,
      payerName: prismaPayment.payerName ?? undefined,
      payerDocument: prismaPayment.payerDocument ?? undefined,
      payerEmail: prismaPayment.payerEmail ?? undefined,
      status: toDomainPaymentStatus(prismaPayment.status),
      environment: toDomainEnvironment(prismaPayment.environment),
      paymentMethod: toDomainPaymentMethod(prismaPayment.paymentMethod),
      paymentDetails: fromPrismaJsonObject(prismaPayment.paymentDetails),
      acquirerId: prismaPayment.acquirerId ?? undefined,
      totalRefunded: prismaPayment.totalRefunded ?? 0,
      pixCharge: prismaPayment.pixCharge
        ? {
            id: prismaPayment.pixCharge.id,
            storeId: prismaPayment.pixCharge.storeId,
            amount: prismaPayment.pixCharge.amount,
            currency: prismaPayment.pixCharge.currency,
            status: toDomainPixChargeStatus(prismaPayment.pixCharge.status),
            pixQrCode: prismaPayment.pixCharge.pixQrCode,
            pixCopyPaste: prismaPayment.pixCharge.pixCopyPaste,
            pixTxId: prismaPayment.pixCharge.pixTxId,
            expiresAt: prismaPayment.pixCharge.expiresAt,
            paidAt: prismaPayment.pixCharge.paidAt ?? undefined,
            cancelledAt: prismaPayment.pixCharge.cancelledAt ?? undefined,
            createdAt: prismaPayment.pixCharge.createdAt,
            updatedAt: prismaPayment.pixCharge.updatedAt,
          }
        : undefined,
      items: (prismaPayment.items ?? []).map((item) => ({
        id: item.id,
        productId: item.productId ?? undefined,
        productExternalId: item.productExternalId ?? undefined,
        name: item.name,
        description: item.description ?? undefined,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
        imageUrl: item.imageUrl ?? undefined,
        metadata: fromPrismaJsonObject(item.metadata),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })),
      card: toDomainPaymentCard(prismaPayment),
      expiresAt: prismaPayment.expiresAt ?? undefined,
      paidAt: prismaPayment.paidAt ?? undefined,
      expectedReleaseAt: prismaPayment.expectedReleaseAt ?? undefined,
      releasedAt: prismaPayment.releasedAt ?? undefined,
      failedReason: prismaPayment.failedReason ?? undefined,
      failedAt: prismaPayment.failedAt ?? undefined,
      checkoutSessionId: prismaPayment.checkoutSessionId ?? undefined,
      disputeScheduledAt: prismaPayment.disputeScheduledAt,
      metadata: fromPrismaJsonObject(prismaPayment.metadata),
      dispute: prismaPayment.dispute
        ? {
            id: prismaPayment.dispute.id,
            status: toDomainDisputeStatus(prismaPayment.dispute.status),
            reason: toDomainDisputeReason(prismaPayment.dispute.reason),
            amount: prismaPayment.dispute.amount,
          }
        : null,
      createdAt: prismaPayment.createdAt,
      updatedAt: prismaPayment.updatedAt,
    };

    return DomainPayment.reconstitute(props);
  }
}

/** As quatro colunas do cartao viram o resumo, ou nada fora do cartao. */
function toDomainPaymentCard(row: {
  cardBrand: PaymentWithRelations['cardBrand'];
  cardLast4: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
}): PaymentCard | undefined {
  if (!row.cardBrand || !row.cardLast4 || row.cardExpMonth === null || row.cardExpYear === null) {
    return undefined;
  }
  return {
    brand: toDomainCardBrand(row.cardBrand),
    last4: row.cardLast4,
    expMonth: row.cardExpMonth,
    expYear: row.cardExpYear,
  };
}
