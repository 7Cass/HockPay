import { describe, expect, it, vi } from 'vitest';
import { Environment } from '@hockpay/core';
import { DashboardOverviewRepository } from './dashboard-overview.repository';

const range = {
  storeId: 'store-1',
  environment: Environment.LIVE,
  accountId: 'account-live',
  startDate: new Date('2026-11-01T00:00:00.000Z'),
  endDate: new Date('2026-11-30T23:59:59.999Z'),
};

describe('DashboardOverviewRepository', () => {
  it('reads the fee from the PAYMENT_RECEIVED rows that charged it', async () => {
    // Medido em 2026-09-16: bruto 3.378.850, liquido 3.325.674 e `feeVolume` 0.
    // O ledger nunca grava `FEE_CHARGED`; a taxa vive em `fee` do recebimento.
    const prisma = {
      transaction: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amount: 3_378_850, fee: 53_176, netAmount: 3_325_674 },
          _count: { id: 21 },
        }),
      },
    };
    const repository = new DashboardOverviewRepository(prisma as any);

    const performance = await repository.getPerformance(range);

    expect(performance).toEqual({
      grossVolume: 3_378_850,
      netVolume: 3_325_674,
      feeVolume: 53_176,
      salesCount: 21,
    });
    expect(performance.grossVolume - performance.feeVolume).toBe(performance.netVolume);
    expect(prisma.transaction.aggregate).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ accountId: 'account-live', type: 'PAYMENT_RECEIVED' }),
        _sum: { amount: true, fee: true, netAmount: true },
      }),
    );
  });

  it('counts payments and links of the session environment only', async () => {
    const prisma = {
      payment: { count: vi.fn().mockResolvedValue(0) },
      paymentLink: { count: vi.fn().mockResolvedValue(0) },
    };
    const repository = new DashboardOverviewRepository(prisma as any);

    await repository.getConversion(range);

    const calls = [...prisma.payment.count.mock.calls, ...prisma.paymentLink.count.mock.calls];
    expect(calls).toHaveLength(5);
    for (const [args] of calls) {
      expect(args.where).toMatchObject({ storeId: 'store-1', environment: Environment.LIVE });
    }
  });

  it('scopes status breakdown, attention and recent payments to the session environment', async () => {
    const prisma = {
      payment: {
        groupBy: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
      paymentLink: { count: vi.fn().mockResolvedValue(0) },
      webhookLog: { count: vi.fn().mockResolvedValue(0) },
      alertDeliveryLog: { count: vi.fn().mockResolvedValue(0) },
    };
    const repository = new DashboardOverviewRepository(prisma as any);

    await repository.getPaymentStatusBreakdown(range);
    await repository.getAttention(range);
    await repository.getRecentPayments('store-1', Environment.LIVE, 10);

    const scoped = { storeId: 'store-1', environment: Environment.LIVE };
    expect(prisma.payment.groupBy.mock.calls[0][0].where).toMatchObject(scoped);
    for (const [args] of prisma.payment.count.mock.calls) {
      expect(args.where).toMatchObject(scoped);
    }
    for (const [args] of prisma.paymentLink.count.mock.calls) {
      expect(args.where).toMatchObject(scoped);
    }
    expect(prisma.payment.findMany.mock.calls[0][0].where).toEqual(scoped);
  });
});
