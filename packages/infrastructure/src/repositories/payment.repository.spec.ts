import { describe, expect, it, vi } from 'vitest';
import { Environment, Payment, PaymentMethod, PaymentStatus } from '@hockpay/core';
import { PaymentRepository } from './payment.repository';

describe('PaymentRepository', () => {
  it('locks and rehydrates a payment by id', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'payment-1' }]),
      payment: {
        findUnique: vi.fn().mockResolvedValue(makePaymentRow()),
      },
    };
    const repository = new PaymentRepository(prisma as any);

    const payment = await repository.findByIdForUpdate('payment-1');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw.mock.calls[0][1]).toBe('payment-1');
    expect(String(prisma.$queryRaw.mock.calls[0][0].join(' '))).toContain('FOR UPDATE');
    expect(prisma.payment.findUnique).toHaveBeenCalledWith({
      where: { id: 'payment-1' },
      include: {
        pixCharge: true,
        items: { orderBy: { createdAt: 'asc' } },
        dispute: { select: { id: true, status: true, reason: true, amount: true } },
      },
    });
    expect(payment?.id).toBe('payment-1');
    expect(payment?.totalRefunded).toBe(2_500);
  });

  it('checks payment externalId uniqueness inside a store environment', async () => {
    const prisma = {
      payment: {
        count: vi.fn().mockResolvedValue(1),
      },
    };
    const repository = new PaymentRepository(prisma as never);

    await expect(repository.externalIdExists('order-1', 'store-1', Environment.LIVE)).resolves.toBe(
      true,
    );
    expect(prisma.payment.count).toHaveBeenCalledWith({
      where: {
        externalId: 'order-1',
        storeId: 'store-1',
        environment: Environment.LIVE,
      },
    });
  });

  it('pages the payments due for release oldest first and resumes after the cursor', async () => {
    const expectedReleaseAt = new Date('2026-11-30T03:00:00Z');
    const now = new Date('2026-12-01T00:00:00Z');
    const prisma = {
      payment: {
        findMany: vi.fn().mockResolvedValue([{ id: 'payment-2', expectedReleaseAt }]),
      },
    };
    const repository = new PaymentRepository(prisma as never);

    await expect(repository.findConfirmedForSettlement('store-1', now, 100)).resolves.toEqual([
      { id: 'payment-2', expectedReleaseAt },
    ]);
    expect(prisma.payment.findMany).toHaveBeenLastCalledWith({
      where: {
        storeId: 'store-1',
        status: PaymentStatus.CONFIRMED,
        expectedReleaseAt: { lte: now },
      },
      select: { id: true, expectedReleaseAt: true },
      orderBy: [{ expectedReleaseAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });

    await repository.findConfirmedForSettlement('store-1', now, 100, {
      id: 'payment-1',
      expectedReleaseAt,
    });
    expect(prisma.payment.findMany).toHaveBeenLastCalledWith({
      where: {
        storeId: 'store-1',
        status: PaymentStatus.CONFIRMED,
        expectedReleaseAt: { lte: now },
        OR: [
          { expectedReleaseAt: { gt: expectedReleaseAt } },
          { expectedReleaseAt, id: { gt: 'payment-1' } },
        ],
      },
      select: { id: true, expectedReleaseAt: true },
      orderBy: [{ expectedReleaseAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
  });

  it('reads the earliest expected release of the store in one environment', async () => {
    const expectedReleaseAt = new Date('2026-12-30T03:00:00Z');
    const findFirst = vi.fn().mockResolvedValueOnce({ expectedReleaseAt });
    const repository = new PaymentRepository({ payment: { findFirst } } as never);

    await expect(
      repository.findEarliestExpectedRelease('store-1', Environment.LIVE),
    ).resolves.toEqual(expectedReleaseAt);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        storeId: 'store-1',
        environment: Environment.LIVE,
        status: PaymentStatus.CONFIRMED,
        expectedReleaseAt: { not: null },
      },
      select: { expectedReleaseAt: true },
      orderBy: { expectedReleaseAt: 'asc' },
    });

    findFirst.mockResolvedValueOnce(null);
    await expect(
      repository.findEarliestExpectedRelease('store-1', Environment.LIVE),
    ).resolves.toBeNull();
  });

  it('sums the releases of a day as numbers, and is null when none is left', async () => {
    const earliest = new Date('2026-12-30T03:00:00Z');
    const before = new Date('2026-12-31T03:00:00Z');
    const $queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { earliest, amount: 20_000n, fee: 238n, refundedAmount: null, refundedFee: null },
      ])
      .mockResolvedValueOnce([
        { earliest, amount: 20_000n, fee: 238n, refundedAmount: 5_000n, refundedFee: 59n },
      ])
      // Agregacao sem linha nenhuma.
      .mockResolvedValueOnce([
        { earliest: null, amount: null, fee: null, refundedAmount: null, refundedFee: null },
      ]);
    const repository = new PaymentRepository({ $queryRaw } as never);
    const read = () => repository.sumConfirmedReleasingBefore('store-1', Environment.TEST, before);

    const sums = { earliest, amount: 20_000, fee: 238 };
    await expect(read()).resolves.toEqual({ ...sums, refundedAmount: 0, refundedFee: 0 });
    await expect(read()).resolves.toEqual({ ...sums, refundedAmount: 5_000, refundedFee: 59 });
    await expect(read()).resolves.toBeNull();
  });

  it('locks and rehydrates a store-scoped payment by id', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'payment-1' }]),
      payment: {
        findFirst: vi.fn().mockResolvedValue(makePaymentRow()),
      },
    };
    const repository = new PaymentRepository(prisma as any);

    const payment = await repository.findByIdAndStoreIdForUpdate('payment-1', 'store-1');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw.mock.calls[0][1]).toBe('payment-1');
    expect(prisma.$queryRaw.mock.calls[0][2]).toBe('store-1');
    expect(String(prisma.$queryRaw.mock.calls[0][0].join(' '))).toContain('AND store_id =');
    expect(String(prisma.$queryRaw.mock.calls[0][0].join(' '))).toContain('FOR UPDATE');
    expect(prisma.payment.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'payment-1',
        storeId: 'store-1',
      },
      include: {
        pixCharge: true,
        items: { orderBy: { createdAt: 'asc' } },
        dispute: { select: { id: true, status: true, reason: true, amount: true } },
      },
    });
    expect(payment?.id).toBe('payment-1');
  });

  it('rehydrates refund and acquirer fields from persistence', async () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const updatedAt = new Date('2026-01-01T00:01:00.000Z');
    const expiresAt = new Date('2026-01-01T01:00:00.000Z');
    const paymentDetails = {
      installments: 3,
      authorizationCode: 'auth-123',
    };

    const prisma = {
      payment: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'payment-1',
          storeId: 'store-1',
          customerId: null,
          externalId: 'external-1',
          amount: 10_000,
          fee: 1_000,
          netAmount: 9_000,
          currency: 'BRL',
          description: 'Order #1',
          payerName: 'Customer',
          payerDocument: '52998224725',
          payerEmail: 'customer@example.com',
          status: PaymentStatus.CONFIRMED,
          environment: Environment.TEST,
          paymentMethod: PaymentMethod.CREDIT_CARD,
          paymentDetails,
          acquirerId: 'acquirer-1',
          totalRefunded: 2_500,
          pixQrCode: null,
          pixCopyPaste: null,
          pixTxId: null,
          expiresAt,
          paidAt: null,
          releasedAt: null,
          failedReason: null,
          metadata: null,
          createdAt,
          updatedAt,
        }),
      },
    };

    const repository = new PaymentRepository(prisma as any);

    const payment = await repository.findById('payment-1');

    expect(payment?.totalRefunded).toBe(2_500);
    expect(payment?.paymentMethod).toBe(PaymentMethod.CREDIT_CARD);
    expect(payment?.paymentDetails).toEqual(paymentDetails);
    expect(payment?.acquirerId).toBe('acquirer-1');
  });

  it('writes the term at birth and the expected release date on update, and reads both back', async () => {
    const prisma = {
      payment: {
        create: vi.fn(),
        update: vi.fn(),
        findUnique: vi.fn(),
      },
    };
    const repository = new PaymentRepository(prisma as never);
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 10_000,
      fee: 165,
      netAmount: 9_835,
      releaseDays: 7,
    });

    await repository.save(payment);
    expect(prisma.payment.create.mock.calls[0][0].data).toMatchObject({
      releaseDays: 7,
      expectedReleaseAt: null,
    });

    payment.confirm();
    await repository.update(payment);
    const { data } = prisma.payment.update.mock.calls[0][0];
    expect(data.expectedReleaseAt).toEqual(payment.expectedReleaseAt);
    // O prazo e o do nascimento: o update nunca o regrava.
    expect(data).not.toHaveProperty('releaseDays');

    prisma.payment.findUnique.mockResolvedValue({
      ...makePaymentRow(),
      releaseDays: 7,
      expectedReleaseAt: payment.expectedReleaseAt,
    });
    const read = await repository.findById(payment.id);
    expect(read?.releaseDays).toBe(7);
    expect(read?.expectedReleaseAt).toEqual(payment.expectedReleaseAt);
  });

  describe('card attempts of the Taxa de Recusa', () => {
    const range = {
      from: new Date('2026-12-06T14:00:00.000Z'),
      to: new Date('2026-12-06T15:00:00.000Z'),
    };
    // LIVE credit cards only: Pix (failed or expired) and TEST never count.
    const cardWhere = {
      storeId: 'store-1',
      environment: Environment.LIVE,
      createdAt: { gte: range.from, lt: range.to },
      paymentMethod: PaymentMethod.CREDIT_CARD,
    };

    it('counts the attempts and lists the Recusas oldest first', async () => {
      const prisma = {
        payment: {
          count: vi.fn().mockResolvedValue(10),
          findMany: vi.fn().mockResolvedValue([{ id: 'payment-1' }, { id: 'payment-2' }]),
        },
      };
      const repository = new PaymentRepository(prisma as never);

      await expect(repository.liveCardAttemptsBetween('store-1', range)).resolves.toEqual({
        attempts: 10,
        declinedIds: ['payment-1', 'payment-2'],
      });
      expect(prisma.payment.count).toHaveBeenCalledWith({ where: cardWhere });
      expect(prisma.payment.findMany).toHaveBeenCalledWith({
        where: { ...cardWhere, status: PaymentStatus.FAILED },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
    });

    it('counts the attempts and the Recusas of the history', async () => {
      const prisma = {
        payment: { count: vi.fn().mockResolvedValueOnce(40).mockResolvedValueOnce(4) },
      };
      const repository = new PaymentRepository(prisma as never);

      await expect(repository.liveCardAttemptSummaryBetween('store-1', range)).resolves.toEqual({
        attempts: 40,
        declined: 4,
      });
      expect(prisma.payment.count).toHaveBeenNthCalledWith(1, { where: cardWhere });
      expect(prisma.payment.count).toHaveBeenNthCalledWith(2, {
        where: { ...cardWhere, status: PaymentStatus.FAILED },
      });
    });

    it('counts the sales by paidAt, in any status and without the Pix', async () => {
      const prisma = { payment: { count: vi.fn().mockResolvedValue(12) } };
      const repository = new PaymentRepository(prisma as never);

      await expect(repository.liveCardSalesCountBetween('store-1', range)).resolves.toBe(12);
      expect(prisma.payment.count).toHaveBeenCalledWith({
        where: {
          storeId: 'store-1',
          environment: Environment.LIVE,
          paidAt: { gte: range.from, lt: range.to },
          paymentMethod: PaymentMethod.CREDIT_CARD,
        },
      });
    });
  });
});

function makePaymentRow() {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const updatedAt = new Date('2026-01-01T00:01:00.000Z');
  const expiresAt = new Date('2026-01-01T01:00:00.000Z');

  return {
    id: 'payment-1',
    storeId: 'store-1',
    customerId: null,
    pixChargeId: null,
    externalId: 'external-1',
    amount: 10_000,
    fee: 1_000,
    netAmount: 9_000,
    currency: 'BRL',
    description: 'Order #1',
    payerName: 'Customer',
    payerDocument: '52998224725',
    payerEmail: 'customer@example.com',
    status: PaymentStatus.CONFIRMED,
    environment: Environment.TEST,
    paymentMethod: PaymentMethod.CREDIT_CARD,
    paymentDetails: {
      installments: 3,
      authorizationCode: 'auth-123',
    },
    acquirerId: 'acquirer-1',
    totalRefunded: 2_500,
    expiresAt,
    paidAt: null,
    releasedAt: null,
    failedReason: null,
    metadata: null,
    createdAt,
    updatedAt,
  };
}
