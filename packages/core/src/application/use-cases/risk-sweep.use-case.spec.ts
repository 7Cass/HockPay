import { describe, expect, it } from 'vitest';
import { RiskSweepUseCase } from './risk-sweep.use-case';
import { Store } from '../../domain/entities/store.entity';
import { Suspicion } from '../../domain/entities/suspicion.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { Environment } from '../../domain/value-objects/environment.vo';
import { SuspicionAlreadyOpenError } from '../../domain/errors/suspicion-already-open.error';

const NOW = new Date('2026-12-06T15:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60 * 1000);
}

function storeAt(
  id: string,
  liveStatus: StoreLiveStatus,
  { isActive = true }: { isActive?: boolean } = {},
): Store {
  return Store.reconstitute({
    id,
    merchantId: `merchant-${id}`,
    name: `Loja ${id}`,
    slug: id,
    isActive,
    liveStatus,
    settlementDays: 30,
    feePercent: 1.5,
    feeFixed: 15,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

interface PaidPayment {
  id: string;
  storeId: string;
  environment: Environment;
  amount: number;
  paidAt: Date;
}

/** Five Pix of R$ 1.000 paid in the last hour: the documented recipe. */
function recipe(storeId: string, environment = Environment.LIVE): PaidPayment[] {
  return [50, 40, 30, 20, 10].map((minutes, index) => ({
    id: `${storeId}-pay-${index + 1}`,
    storeId,
    environment,
    amount: 100_000,
    paidAt: minutesAgo(minutes),
  }));
}

/**
 * In-memory doubles for the ports the sweep reads and writes. Payments are a
 * plain list and the aggregation filters it the way the port promises: LIVE
 * only, by `paidAt` in a half-open range, whatever the status.
 */
function makeHarness({
  stores,
  payments = [],
  suspicions = [],
  failCreateFor,
  openedConcurrentlyFor,
}: {
  stores: Store[];
  payments?: PaidPayment[];
  suspicions?: Suspicion[];
  /** A store whose write fails for a reason the sweep does not know. */
  failCreateFor?: string;
  /** A store another sweep raised for between `findOpen` and the write. */
  openedConcurrentlyFor?: string;
}) {
  const saved: Suspicion[] = [...suspicions];
  const trail: unknown[] = [];

  const livePaid = (storeId: string, range: { from: Date; to: Date }) =>
    payments.filter(
      (payment) =>
        payment.storeId === storeId &&
        payment.environment === Environment.LIVE &&
        payment.paidAt >= range.from &&
        payment.paidAt < range.to,
    );

  const repos = {
    storeRepository: {
      listActive: async () => stores.filter((store) => store.isActive),
    },
    paymentRepository: {
      liveVolumeBetween: async (storeId: string, range: { from: Date; to: Date }) => {
        const paid = livePaid(storeId, range);
        return {
          total: paid.reduce((sum, payment) => sum + payment.amount, 0),
          paymentIds: paid.map((payment) => payment.id),
        };
      },
      liveTotalBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        livePaid(storeId, range).reduce((sum, payment) => sum + payment.amount, 0),
    },
    suspicionRepository: {
      create: async (suspicion: Suspicion) => {
        if (suspicion.storeId === failCreateFor) {
          throw new Error('connection reset');
        }
        if (suspicion.storeId === openedConcurrentlyFor) {
          throw new SuspicionAlreadyOpenError(suspicion.storeId, suspicion.type);
        }
        saved.push(suspicion);
      },
      findOpen: async (storeId: string, type: string) =>
        saved.find((s) => s.storeId === storeId && s.type === type && s.status === 'OPEN') ?? null,
      findLatest: async (storeId: string, type: string) =>
        saved
          .filter((s) => s.storeId === storeId && s.type === type)
          .sort((a, b) => b.evidence.windowEnd.getTime() - a.evidence.windowEnd.getTime())[0] ??
        null,
    },
    operatorAuditLogRepository: {
      append: async (line: unknown) => {
        trail.push(line);
      },
    },
  };

  const unitOfWork = { execute: async (work: any) => work(repos) } as any;
  const raised = () => saved.slice(suspicions.length);

  return { unitOfWork, raised, trail };
}

describe('RiskSweepUseCase', () => {
  it('raises a volume Suspicion against the floor when a store with no history confirms R$ 5.000 in the hour', async () => {
    const store = storeAt('store-1', StoreLiveStatus.APPROVED);
    const { unitOfWork, raised, trail } = makeHarness({
      stores: [store],
      payments: recipe('store-1'),
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(1);
    expect(raised()[0].toObject()).toMatchObject({
      storeId: 'store-1',
      type: 'VOLUME',
      status: 'OPEN',
      evidence: {
        measure: 500_000,
        storeAverage: 0,
        floor: 500_000,
        threshold: 500_000,
        reference: 'FLOOR',
        windowStart: new Date(NOW.getTime() - HOUR),
        windowEnd: NOW,
        paymentIds: [
          'store-1-pay-1',
          'store-1-pay-2',
          'store-1-pay-3',
          'store-1-pay-4',
          'store-1-pay-5',
        ],
      },
    });
    // The engine is not an operator: nothing it does lands on the trail.
    expect(trail).toHaveLength(0);
  });

  /**
   * R$ 48.000 a day for the 30 days before the window: R$ 1.440.000 over 720
   * hours is an hourly average of R$ 2.000 (200.000 cents), and 5 x that is
   * R$ 10.000 -- above the R$ 5.000 floor, so the store's own history rules.
   */
  function busyHistory(storeId: string): PaidPayment[] {
    const windowStart = NOW.getTime() - HOUR;
    return Array.from({ length: 30 }, (_, day) => ({
      id: `${storeId}-history-${day}`,
      storeId,
      environment: Environment.LIVE,
      amount: 4_800_000,
      paidAt: new Date(windowStart - day * DAY - HOUR),
    }));
  }

  function hourOf(storeId: string, amounts: number[]): PaidPayment[] {
    return amounts.map((amount, index) => ({
      id: `${storeId}-hour-${index + 1}`,
      storeId,
      environment: Environment.LIVE,
      amount,
      paidAt: minutesAgo(55 - index * 10),
    }));
  }

  it('raises against the store average when 5 x its hourly average is above the floor', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: [...busyHistory('store-1'), ...hourOf('store-1', [600_000, 400_000])],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(1);
    expect(raised()[0].evidence).toMatchObject({
      measure: 1_000_000,
      storeAverage: 200_000,
      floor: 500_000,
      threshold: 1_000_000,
      reference: 'STORE_AVERAGE',
      paymentIds: ['store-1-hour-1', 'store-1-hour-2'],
    });
  });

  it('raises nothing below the threshold, even above the floor', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      // R$ 9.999,99: past the floor, one cent short of 5 x the average.
      payments: [...busyHistory('store-1'), ...hourOf('store-1', [500_000, 499_999])],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });

  /**
   * 719 cents more of history: the hourly average is 200.000,99 cents, so
   * 5 x it is 1.000.004,99. The rule compares against that, not against the
   * average rounded down.
   */
  function busyHistoryPlusChange(storeId: string): PaidPayment[] {
    return [
      ...busyHistory(storeId),
      {
        id: `${storeId}-history-change`,
        storeId,
        environment: Environment.LIVE,
        amount: 719,
        paidAt: new Date(NOW.getTime() - 2 * DAY),
      },
    ];
  }

  it('raises nothing under k x the unrounded average, even at k x the average rounded down', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: [...busyHistoryPlusChange('store-1'), ...hourOf('store-1', [600_000, 400_004])],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });

  it('stores the threshold rounded up to the cent, so the measure that raised reaches it', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: [...busyHistoryPlusChange('store-1'), ...hourOf('store-1', [600_000, 400_005])],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(1);
    expect(raised()[0].evidence).toMatchObject({
      measure: 1_000_005,
      storeAverage: 200_000,
      threshold: 1_000_005,
      reference: 'STORE_AVERAGE',
    });
  });

  it.each([
    StoreLiveStatus.NOT_REQUESTED,
    StoreLiveStatus.PENDING,
    StoreLiveStatus.REJECTED,
    StoreLiveStatus.SUSPENDED,
  ])('does not sweep a store that is %s for LIVE', async (liveStatus) => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', liveStatus)],
      payments: recipe('store-1'),
    });

    const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(result.storesSwept).toBe(0);
    expect(raised()).toHaveLength(0);
  });

  it('does not sweep an inactive store, even approved for LIVE', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED, { isActive: false })],
      payments: recipe('store-1'),
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });

  function previous(status: 'OPEN' | 'CONFIRMED' | 'DISMISSED', windowEnd: Date): Suspicion {
    return Suspicion.reconstitute({
      id: `previous-${status}`,
      storeId: 'store-1',
      type: 'VOLUME',
      status,
      evidence: {
        measure: 500_000,
        storeAverage: 0,
        floor: 500_000,
        threshold: 500_000,
        reference: 'FLOOR',
        windowStart: new Date(windowEnd.getTime() - HOUR),
        windowEnd,
        paymentIds: ['older'],
      },
      createdAt: windowEnd,
    });
  }

  it('raises no second Suspicion while one is open for the store', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: recipe('store-1'),
      suspicions: [previous('OPEN', minutesAgo(90))],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });

  it('does not count again the payments a resolved Suspicion already covered', async () => {
    // The recipe was paid 50 to 10 minutes ago; the last Suspicion's window
    // ended 25 minutes ago. Only the two Pix after it count: R$ 2.000.
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: recipe('store-1'),
      suspicions: [previous('DISMISSED', minutesAgo(25))],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });

  it('raises again right after the resolution when the peak went on past the previous window', async () => {
    const before = recipe('store-1').slice(0, 2); // 50 and 40 minutes ago
    const after = [25, 20, 15, 10, 5].map((minutes, index) => ({
      id: `store-1-after-${index + 1}`,
      storeId: 'store-1',
      environment: Environment.LIVE,
      amount: 100_000,
      paidAt: minutesAgo(minutes),
    }));
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: [...before, ...after],
      suspicions: [previous('CONFIRMED', minutesAgo(30))],
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(1);
    expect(raised()[0].evidence).toMatchObject({
      measure: 500_000,
      windowStart: minutesAgo(30),
      windowEnd: NOW,
      paymentIds: after.map((payment) => payment.id),
    });
  });

  it('sweeps every approved store on its own, raising only where the rule fires', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [
        storeAt('store-1', StoreLiveStatus.APPROVED),
        storeAt('store-2', StoreLiveStatus.APPROVED),
      ],
      payments: [...recipe('store-1'), ...recipe('store-2').slice(0, 4)],
    });

    const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(result.storesSwept).toBe(2);
    expect(raised().map((suspicion) => suspicion.storeId)).toEqual(['store-1']);
  });

  it('keeps sweeping the other stores when one of them fails', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [
        storeAt('store-1', StoreLiveStatus.APPROVED),
        storeAt('store-2', StoreLiveStatus.APPROVED),
      ],
      payments: [...recipe('store-1'), ...recipe('store-2')],
      failCreateFor: 'store-1',
    });

    const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised().map((suspicion) => suspicion.storeId)).toEqual(['store-2']);
    expect(result.failures).toEqual([
      { storeId: 'store-1', error: expect.stringContaining('connection reset') },
    ]);
  });

  it('skips, without a failure, a store another sweep raised for at the same time', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [
        storeAt('store-1', StoreLiveStatus.APPROVED),
        storeAt('store-2', StoreLiveStatus.APPROVED),
      ],
      payments: [...recipe('store-1'), ...recipe('store-2')],
      openedConcurrentlyFor: 'store-1',
    });

    const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(result.failures).toEqual([]);
    expect(result.raised.map((suspicion) => suspicion.storeId)).toEqual(['store-2']);
    expect(raised().map((suspicion) => suspicion.storeId)).toEqual(['store-2']);
  });

  it('raises nothing for a store with no history one cent short of the floor', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
      payments: hourOf('store-1', [100_000, 100_000, 100_000, 100_000, 99_999]),
    });

    await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised()).toHaveLength(0);
  });
});
