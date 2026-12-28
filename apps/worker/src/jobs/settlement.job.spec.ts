import { Logger } from '@nestjs/common';
import {
  SETTLEMENT_BATCH_SIZE,
  SETTLEMENT_MAX_BATCHES_PER_STORE,
  SettlementJob,
} from './settlement.job';

describe('SettlementJob', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('runs every 15 minutes by default', () => {
    const registerCronJob = jest.fn();
    const job = new SettlementJob(
      {} as never,
      {} as never,
      {} as never,
      {
        registerCronJob,
      } as never,
    );

    job.onModuleInit();

    expect(registerCronJob).toHaveBeenCalledWith(
      expect.objectContaining({
        envName: 'WORKER_CRON_SETTLEMENT',
        defaultExpression: '*/15 * * * *',
      }),
    );
  });

  it('looks for the expected dates already due in each active store and releases them', async () => {
    const now = new Date('2026-01-31T12:00:00.000Z');
    jest.useFakeTimers().setSystemTime(now);

    const storeRepository = {
      listActive: jest.fn().mockResolvedValue([{ id: 'store-1' }, { id: 'store-2' }]),
    };
    const paymentRepository = {
      findConfirmedForSettlement: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'payment-1' }, { id: 'payment-2' }])
        .mockResolvedValueOnce([{ id: 'payment-3' }]),
    };
    const releasePaymentUseCase = {
      execute: jest.fn().mockResolvedValue({ alreadyReleased: false }),
    };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(storeRepository.listActive).toHaveBeenCalledTimes(1);
    expect(paymentRepository.findConfirmedForSettlement).toHaveBeenNthCalledWith(
      1,
      'store-1',
      now,
      100,
      undefined,
    );
    expect(paymentRepository.findConfirmedForSettlement).toHaveBeenNthCalledWith(
      2,
      'store-2',
      now,
      100,
      undefined,
    );
    expect(releasePaymentUseCase.execute).toHaveBeenCalledTimes(3);
  });

  it('leaves an inactive store out, even with a payment due', async () => {
    // A porta so devolve lojas ativas; o job nao busca pagamento de nenhuma outra.
    const stores = [
      { id: 'store-active', isActive: true },
      { id: 'store-inactive', isActive: false },
    ];
    const storeRepository = {
      listActive: jest.fn(async () => stores.filter((store) => store.isActive)),
    };
    const paymentRepository = {
      findConfirmedForSettlement: jest.fn(async (storeId: string) => [
        { id: `payment-of-${storeId}`, expectedReleaseAt: new Date('2026-01-01T03:00:00Z') },
      ]),
    };
    const releasePaymentUseCase = {
      execute: jest.fn().mockResolvedValue({ alreadyReleased: false }),
    };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(releasePaymentUseCase.execute).toHaveBeenCalledTimes(1);
    expect(releasePaymentUseCase.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-active',
        paymentId: 'payment-of-store-active',
        systemInitiated: true,
      }),
    );
  });

  it('does not call release when no payments are eligible', async () => {
    const storeRepository = {
      listActive: jest.fn().mockResolvedValue([{ id: 'store-1' }]),
    };
    const paymentRepository = {
      findConfirmedForSettlement: jest.fn().mockResolvedValue([]),
    };
    const releasePaymentUseCase = { execute: jest.fn() };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(releasePaymentUseCase.execute).not.toHaveBeenCalled();
  });

  it('continues processing later payments when one release fails', async () => {
    const storeRepository = {
      listActive: jest.fn().mockResolvedValue([{ id: 'store-1' }]),
    };
    const paymentRepository = {
      findConfirmedForSettlement: jest
        .fn()
        .mockResolvedValue([{ id: 'payment-1' }, { id: 'payment-2' }, { id: 'payment-3' }]),
    };
    const releasePaymentUseCase = {
      execute: jest
        .fn()
        .mockResolvedValueOnce({ alreadyReleased: false })
        .mockRejectedValueOnce(new Error('release failed'))
        .mockResolvedValueOnce({ alreadyReleased: false }),
    };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(releasePaymentUseCase.execute).toHaveBeenCalledTimes(3);
  });

  it('drains the whole eligible backlog and moves past a payment that always fails', async () => {
    // 250 elegiveis em ordem de expectedReleaseAt; o primeiro falha em toda tentativa.
    const eligible = Array.from({ length: 250 }, (_, index) => ({
      id: `payment-${String(index).padStart(3, '0')}`,
      expectedReleaseAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
    }));
    const released = new Set<string>();
    const storeRepository = {
      listActive: jest.fn().mockResolvedValue([{ id: 'store-1' }]),
    };
    const paymentRepository = {
      // Simula a query: CONFIRMED (ainda nao liberado), ordenado e depois do cursor.
      findConfirmedForSettlement: jest.fn(
        async (_storeId: string, _now: Date, take: number, after?: { id: string }) =>
          eligible
            .filter((payment) => !released.has(payment.id))
            .filter((payment) => !after || payment.id > after.id)
            .slice(0, take),
      ),
    };
    const releasePaymentUseCase = {
      execute: jest.fn(async ({ paymentId }: { paymentId: string }) => {
        if (paymentId === 'payment-000') {
          throw new Error('InvalidBalanceError');
        }
        released.add(paymentId);
        return { alreadyReleased: false };
      }),
    };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(released.size).toBe(249);
    expect(released.has('payment-000')).toBe(false);
    expect(releasePaymentUseCase.execute).toHaveBeenCalledTimes(250);
    expect(paymentRepository.findConfirmedForSettlement).toHaveBeenCalledTimes(3);
    expect(paymentRepository.findConfirmedForSettlement.mock.calls[1][3]).toEqual(eligible[99]);
  });

  it('stops at the batch ceiling and leaves the rest for the next run', async () => {
    const storeRepository = {
      listActive: jest.fn().mockResolvedValue([{ id: 'store-1' }]),
    };
    let next = 0;
    const paymentRepository = {
      findConfirmedForSettlement: jest.fn(async () =>
        Array.from({ length: SETTLEMENT_BATCH_SIZE }, () => ({
          id: `payment-${next++}`,
          expectedReleaseAt: new Date('2026-01-01T00:00:00Z'),
        })),
      ),
    };
    const releasePaymentUseCase = {
      execute: jest.fn().mockResolvedValue({ alreadyReleased: false }),
    };
    const job = new SettlementJob(
      storeRepository as never,
      paymentRepository as never,
      releasePaymentUseCase as never,
    );

    await job.processSettlements();

    expect(paymentRepository.findConfirmedForSettlement).toHaveBeenCalledTimes(
      SETTLEMENT_MAX_BATCHES_PER_STORE,
    );
    expect(Logger.prototype.warn).toHaveBeenCalledTimes(1);
  });
});
