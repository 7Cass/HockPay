import { describe, expect, it, vi } from 'vitest';
import {
  calculateDelta,
  GetDashboardOverviewUseCase,
  IDashboardOverviewRepository,
} from './get-dashboard-overview.use-case';
import { Environment } from '../../domain/value-objects/environment.vo';

describe('GetDashboardOverviewUseCase', () => {
  it('builds the overview contract with equivalent previous period and deltas', async () => {
    const repository: IDashboardOverviewRepository = {
      getAccountBalanceByStoreId: vi.fn().mockResolvedValue({
        accountId: 'account-1',
        available: 100_00,
        pending: 20_00,
        blocked: 5_00,
        currency: 'BRL',
      }),
      // Atual: 20.000 liberados - 1.000 estornados - 2.000 sacados + 500 de
      // saque devolvido + 500 de Disputa ganha = 18.000 disponivel.
      getLedgerMovement: vi
        .fn()
        .mockResolvedValueOnce({
          paymentReceived: 27_000,
          paymentReleased: 20_000,
          refundDeducted: 1_000,
          withdrawalSent: 2_000,
          withdrawalReversed: 500,
          disputeOpened: 0,
          disputeWon: 500,
          feeCharged: 0,
        })
        .mockResolvedValueOnce({
          paymentReceived: 13_500,
          paymentReleased: 9_000,
          refundDeducted: 0,
          withdrawalSent: 0,
          withdrawalReversed: 0,
          disputeOpened: 0,
          disputeWon: 0,
          feeCharged: 0,
        }),
      getPerformance: vi
        .fn()
        .mockResolvedValueOnce({
          grossVolume: 30_000,
          netVolume: 27_000,
          feeVolume: 3_000,
          salesCount: 3,
        })
        .mockResolvedValueOnce({
          grossVolume: 15_000,
          netVolume: 13_500,
          feeVolume: 1_500,
          salesCount: 3,
        }),
      getConversion: vi.fn().mockResolvedValue({
        paymentApprovalRate: 0.5,
        paymentAttempts: 4,
        approvedPayments: 2,
        linkConversionRate: 0.25,
        linksCreated: 4,
        linksOpened: 3,
        linksPaid: 1,
      }),
      getChart: vi
        .fn()
        .mockResolvedValue([{ date: '2026-05-10', netVolume: 9_000, salesCount: 1 }]),
      getPaymentStatusBreakdown: vi
        .fn()
        .mockResolvedValue([{ status: 'CONFIRMED', count: 2, amount: 20_000 }]),
      getAttention: vi.fn().mockResolvedValue({
        pendingPayments: 1,
        failedPayments: 2,
        expiredPayments: 3,
        refundedPayments: 4,
        failedWebhookDeliveries: 5,
        pendingWebhookDeliveries: 6,
        failedAlertDeliveries: 7,
        pendingAlertDeliveries: 8,
        expiredLinks: 9,
        cancelledLinks: 10,
      }),
      getIntegrationsHealth: vi.fn().mockResolvedValue({
        activeWebhooks: 1,
        activeAlerts: 2,
        failedWebhookDeliveries: 5,
        failedAlertDeliveries: 7,
      }),
      getRecentPayments: vi.fn().mockResolvedValue([
        {
          id: 'payment-1',
          amount: 10_000,
          netAmount: 9_000,
          currency: 'BRL',
          status: 'CONFIRMED',
          origin: 'api',
          createdAt: '2026-05-14T12:00:00.000Z',
        },
      ]),
    };

    const useCase = new GetDashboardOverviewUseCase(repository);
    const result = await useCase.execute({
      storeId: 'store-1',
      startDate: new Date('2026-05-10T00:00:00.000Z'),
      endDate: new Date('2026-05-14T23:59:59.999Z'),
      environment: Environment.LIVE,
    });

    expect(result.period).toEqual({
      startDate: '2026-05-10T00:00:00.000Z',
      endDate: '2026-05-14T23:59:59.999Z',
      previousStartDate: '2026-05-05T00:00:00.000Z',
      previousEndDate: '2026-05-09T23:59:59.999Z',
    });
    expect(result.balance).toMatchObject({
      currency: 'BRL',
      availableDelta: 1,
      pendingDelta: 1,
    });
    expect(result.performance).toMatchObject({
      grossVolume: 30_000,
      netVolume: 27_000,
      feeVolume: 3_000,
      salesCount: 3,
      averageTicket: 10_000,
      grossVolumeDelta: 1,
      netVolumeDelta: 1,
      salesCountDelta: 0,
      averageTicketDelta: 1,
    });
    expect(result.integrationsHealth.environment).toBe('LIVE');
    expect(repository.getPerformance).toHaveBeenNthCalledWith(2, {
      storeId: 'store-1',
      environment: Environment.LIVE,
      accountId: 'account-1',
      startDate: new Date('2026-05-05T00:00:00.000Z'),
      endDate: new Date('2026-05-09T23:59:59.999Z'),
    });
  });

  it('scopes payment and link reads to the session environment, not only the ledger', async () => {
    // Pagamento e link tem coluna de ambiente. Antes, so o ledger chegava
    // escopado (pelo accountId): a sessao LIVE via conversao, status e
    // recentes do TEST na mesma tela.
    const repository = emptyRepository();
    const useCase = new GetDashboardOverviewUseCase(repository);

    await useCase.execute({
      storeId: 'store-1',
      startDate: new Date('2026-05-10T00:00:00.000Z'),
      endDate: new Date('2026-05-14T23:59:59.999Z'),
      environment: Environment.LIVE,
    });

    const scoped = expect.objectContaining({ storeId: 'store-1', environment: Environment.LIVE });
    expect(repository.getConversion).toHaveBeenCalledWith(scoped);
    expect(repository.getPaymentStatusBreakdown).toHaveBeenCalledWith(scoped);
    expect(repository.getAttention).toHaveBeenCalledWith(scoped);
    expect(repository.getRecentPayments).toHaveBeenCalledWith('store-1', Environment.LIVE, 10);
  });

  it('uses the required zero-base delta semantics', () => {
    expect(calculateDelta(0, 0)).toBe(0);
    expect(calculateDelta(10, 0)).toBeNull();
    expect(calculateDelta(15, 10)).toBe(0.5);
  });
});

function emptyRepository(): IDashboardOverviewRepository {
  const performance = { grossVolume: 0, netVolume: 0, feeVolume: 0, salesCount: 0 };
  return {
    getAccountBalanceByStoreId: vi.fn().mockResolvedValue({
      accountId: 'account-live',
      available: 0,
      pending: 0,
      blocked: 0,
      currency: 'BRL',
    }),
    getLedgerMovement: vi.fn().mockResolvedValue({
      paymentReceived: 0,
      paymentReleased: 0,
      refundDeducted: 0,
      withdrawalSent: 0,
      withdrawalReversed: 0,
      disputeOpened: 0,
      disputeWon: 0,
      feeCharged: 0,
    }),
    getPerformance: vi.fn().mockResolvedValue(performance),
    getConversion: vi.fn().mockResolvedValue({
      paymentApprovalRate: 0,
      paymentAttempts: 0,
      approvedPayments: 0,
      linkConversionRate: 0,
      linksCreated: 0,
      linksOpened: 0,
      linksPaid: 0,
    }),
    getChart: vi.fn().mockResolvedValue([]),
    getPaymentStatusBreakdown: vi.fn().mockResolvedValue([]),
    getAttention: vi.fn().mockResolvedValue({
      pendingPayments: 0,
      failedPayments: 0,
      expiredPayments: 0,
      refundedPayments: 0,
      failedWebhookDeliveries: 0,
      pendingWebhookDeliveries: 0,
      failedAlertDeliveries: 0,
      pendingAlertDeliveries: 0,
      expiredLinks: 0,
      cancelledLinks: 0,
    }),
    getIntegrationsHealth: vi.fn().mockResolvedValue({
      activeWebhooks: 0,
      activeAlerts: 0,
      failedWebhookDeliveries: 0,
      failedAlertDeliveries: 0,
    }),
    getRecentPayments: vi.fn().mockResolvedValue([]),
  };
}
