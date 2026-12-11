import { describe, expect, it, vi } from 'vitest';
import { Environment, PaymentLinkListItem, PaymentStatus, PixChargeStatus } from '@hockpay/core';
import { PaymentLinkRepository } from './payment-link.repository';

describe('PaymentLinkRepository', () => {
  it('locks a payment link by store before returning the domain entity', async () => {
    const row = makePaymentLinkRow();
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: row.id }]),
      paymentLink: {
        findFirst: vi.fn().mockResolvedValue(row),
      },
    };
    const repository = new PaymentLinkRepository(prisma as any, 'http://localhost:3333');

    const link = await repository.findByIdAndStoreIdForUpdate(row.id, row.storeId);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.paymentLink.findFirst).toHaveBeenCalledWith({
      where: { id: row.id, storeId: row.storeId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    });
    expect(link?.id).toBe(row.id);
  });

  it('locks a public payment link token before returning the list item', async () => {
    const row = {
      ...makePaymentLinkRow(),
      pixCharge: makePixChargeRow([]),
    };
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: row.id }]),
      paymentLink: {
        findUnique: vi.fn().mockResolvedValue(row),
      },
    };
    const repository = new PaymentLinkRepository(prisma as any, 'http://localhost:3333');

    const item = await repository.findPublicByTokenForUpdate(row.publicToken);

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.paymentLink.findUnique).toHaveBeenCalledWith({
      where: { id: row.id },
      include: expect.any(Object),
    });
    expect(item?.id).toBe(row.id);
    expect(item?.pixCharge.status).toBe(PixChargeStatus.OPEN);
  });

  it('records only the first opening of a link', async () => {
    const prisma = {
      paymentLink: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const repository = new PaymentLinkRepository(prisma as any, 'http://localhost:3333');
    const openedAt = new Date('2026-12-01T12:00:00.000Z');

    await repository.markOpened('link-1', openedAt);

    // O `openedAt: null` no filtro e o que faz a primeira abertura ficar.
    expect(prisma.paymentLink.updateMany).toHaveBeenCalledWith({
      where: { id: 'link-1', openedAt: null },
      data: { openedAt, updatedAt: openedAt },
    });
  });

  it('calculates conversion from paid links over created links', () => {
    const repository = new PaymentLinkRepository({} as any, 'http://localhost:3333');

    const stats = (repository as any).buildStats([
      { status: 'PAID', openedAt: null, amount: 10000 },
      { status: 'ACTIVE', openedAt: null, amount: 20000 },
      { status: 'EXPIRED', openedAt: new Date(), amount: 30000 },
      { status: 'CANCELLED', openedAt: null, amount: 40000 },
    ]);

    expect(stats.total).toBe(4);
    expect(stats.paid).toBe(1);
    expect(stats.opened).toBe(1);
    expect(stats.conversionRate).toBe(0.25);
    expect(stats.paidAmount).toBe(10000);
  });

  it('pages and aggregates authenticated lists in SQL without a store full-scan', async () => {
    const pageRow = {
      ...makePaymentLinkRow(),
      pixCharge: makePixChargeRow([]),
    };
    const prisma = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: pageRow.id }])
        .mockResolvedValueOnce([{ total: 40 }])
        .mockResolvedValueOnce([
          {
            total: 40,
            active: 10,
            opened: 5,
            pending: 8,
            paid: 12,
            expired: 6,
            cancelled: 4,
            paidAmount: 120_000,
          },
        ]),
      paymentLink: {
        findMany: vi
          .fn()
          .mockImplementation(
            async (args: {
              where?: { storeId?: string; id?: { in?: string[] } };
              skip?: number;
              take?: number;
            }) => {
              assertBoundedPaymentLinkListQuery(args);
              return [pageRow];
            },
          ),
      },
    };
    const repository = new PaymentLinkRepository(prisma as any, 'http://localhost:3333');

    const result = await repository.list({
      storeId: 'store-1',
      environment: Environment.TEST,
      page: 2,
      limit: 20,
      status: 'PAID',
      hasFailures: true,
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe(pageRow.id);
    expect(result.total).toBe(40);
    expect(result.stats).toEqual({
      total: 40,
      active: 10,
      opened: 5,
      pending: 8,
      paid: 12,
      expired: 6,
      cancelled: 4,
      conversionRate: 0.3,
      paidAmount: 120_000,
    });
    expect(prisma.paymentLink.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.paymentLink.findMany).toHaveBeenCalledWith({
      where: { id: { in: [pageRow.id] } },
      include: expect.any(Object),
    });

    const sql = prisma.$queryRaw.mock.calls.map((call) => normalizeQuery(call[0])).join('\n');
    const values = prisma.$queryRaw.mock.calls.flatMap((call) => queryValues(call[0]));
    expect(sql).toMatch(/OFFSET/i);
    expect(sql).toMatch(/LIMIT/i);
    expect(sql).toMatch(/COUNT\(\*\)/i);
    expect(sql).toMatch(/SUM\(pl\.amount\)/i);
    expect(sql).toMatch(/EXISTS/i);
    expect(values).toContain(PaymentStatus.FAILED);
    expect(values).toContain('PAID');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
  });

  it('returns zero conversion when there are no links', () => {
    const repository = new PaymentLinkRepository({} as any, 'http://localhost:3333');

    const stats = (repository as any).buildStats([]);

    expect(stats.total).toBe(0);
    expect(stats.conversionRate).toBe(0);
  });

  it('maps all PixCharge payments as stable enriched attempts', () => {
    const repository = new PaymentLinkRepository({} as any, 'http://localhost:3333');
    const row = {
      id: 'link-1',
      storeId: 'store-1',
      pixChargeId: 'charge-1',
      publicToken: 'public-token',
      amount: 5000,
      currency: 'BRL',
      title: 'Venda avulsa',
      description: null,
      internalReference: null,
      expiresAt: null,
      openedAt: null,
      cancelledAt: null,
      createdAt: new Date('2026-05-15T12:00:00.000Z'),
      updatedAt: new Date('2026-05-15T12:00:00.000Z'),
      pixCharge: makePixChargeRow([
        makePaymentRow('payment-2', PaymentStatus.CONFIRMED, '2026-05-15T12:02:00.000Z'),
        makePaymentRow('payment-1', PaymentStatus.FAILED, '2026-05-15T12:01:00.000Z'),
      ]),
    };

    const item: PaymentLinkListItem = (repository as any).toListItem(row);
    // Tipado como o read model do core: o contexto de tentativa e parte do tipo.
    const attempts = item.attempts ?? [];

    expect(attempts.map((attempt) => attempt.id)).toEqual(['payment-1', 'payment-2']);
    expect(attempts.map((attempt) => attempt.attemptNumber)).toEqual([1, 2]);
    expect(attempts[0].attemptCount).toBe(2);
    expect(attempts[1].isLatestAttempt).toBe(true);
    expect(attempts[0].paymentLinkId).toBe('link-1');
    expect(attempts[0].pixCharge?.pixTxId).toBe('pix-tx-id');
  });
});

function assertBoundedPaymentLinkListQuery(args: {
  where?: { storeId?: string; id?: { in?: string[] } | string };
  skip?: number;
  take?: number;
}): void {
  const hasSkipTake = Number.isInteger(args.skip) && Number.isInteger(args.take);
  const idFilter = args.where?.id;
  const pageIds = typeof idFilter === 'object' ? idFilter.in : undefined;
  const boundedByIds = Array.isArray(pageIds) && pageIds.length > 0;
  if (hasSkipTake || boundedByIds) {
    return;
  }
  throw new Error('Payment link list must not full-scan the store');
}

function normalizeQuery(query: { strings?: string[] } | string[]): string {
  if (Array.isArray(query)) {
    return query.join(' ');
  }
  return query.strings?.join(' ') ?? '';
}

function queryValues(query: { values?: unknown[] }): unknown[] {
  return query.values ?? [];
}

function makePaymentLinkRow() {
  return {
    id: 'link-1',
    storeId: 'store-1',
    pixChargeId: 'charge-1',
    publicToken: 'public-token',
    amount: 5000,
    currency: 'BRL',
    environment: 'TEST',
    title: 'Venda avulsa',
    description: null,
    internalReference: null,
    expiresAt: null,
    openedAt: null,
    cancelledAt: null,
    createdAt: new Date('2026-05-15T12:00:00.000Z'),
    updatedAt: new Date('2026-05-15T12:00:00.000Z'),
  };
}

function makePixChargeRow(payments: ReturnType<typeof makePaymentRow>[]) {
  return {
    id: 'charge-1',
    storeId: 'store-1',
    amount: 5000,
    currency: 'BRL',
    status: PixChargeStatus.OPEN,
    pixQrCode: 'qr-code',
    pixCopyPaste: 'pix-copy-paste',
    pixTxId: 'pix-tx-id',
    expiresAt: null,
    paidAt: null,
    cancelledAt: null,
    createdAt: new Date('2026-05-15T12:00:00.000Z'),
    updatedAt: new Date('2026-05-15T12:00:00.000Z'),
    payments,
  };
}

function makePaymentRow(id: string, status: PaymentStatus, createdAt: string) {
  return {
    id,
    storeId: 'store-1',
    customerId: null,
    pixChargeId: 'charge-1',
    externalId: null,
    amount: 5000,
    fee: 90,
    netAmount: 4910,
    currency: 'BRL',
    description: 'Venda avulsa',
    payerName: null,
    payerDocument: null,
    payerEmail: null,
    status,
    environment: 'TEST',
    paymentMethod: 'PIX',
    paymentDetails: null,
    acquirerId: null,
    totalRefunded: 0,
    expiresAt: new Date('2026-05-15T12:30:00.000Z'),
    paidAt: status === PaymentStatus.CONFIRMED ? new Date('2026-05-15T12:03:00.000Z') : null,
    releasedAt: null,
    failedReason: status === PaymentStatus.FAILED ? 'simulated failure' : null,
    metadata: {
      origin: 'payment_link',
      paymentLinkId: 'link-1',
    },
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  };
}
