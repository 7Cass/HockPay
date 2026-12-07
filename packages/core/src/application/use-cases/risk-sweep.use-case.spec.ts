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
  /** Absent: created and never paid. */
  paidAt?: Date;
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
  /** A store and type whose write fails for a reason the sweep does not know. */
  failCreateFor?: { storeId: string; type: string };
  /** A store and type another sweep raised between `findOpen` and the write. */
  openedConcurrentlyFor?: { storeId: string; type: string };
}) {
  const saved: Suspicion[] = [...suspicions];
  const trail: unknown[] = [];

  const livePaid = (storeId: string, range: { from: Date; to: Date }) =>
    payments.filter(
      (payment) =>
        payment.storeId === storeId &&
        payment.environment === Environment.LIVE &&
        payment.paidAt !== undefined &&
        payment.paidAt >= range.from &&
        payment.paidAt < range.to,
    );
  const matches = (suspicion: Suspicion, target?: { storeId: string; type: string }) =>
    !!target && suspicion.storeId === target.storeId && suspicion.type === target.type;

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
      livePaidSummaryBetween: async (storeId: string, range: { from: Date; to: Date }) => {
        const paid = livePaid(storeId, range);
        return {
          total: paid.reduce((sum, payment) => sum + payment.amount, 0),
          count: paid.length,
        };
      },
      liveLargestPaidBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        Math.max(0, ...livePaid(storeId, range).map((payment) => payment.amount)),
      livePaidIdsAtLeast: async (
        storeId: string,
        range: { from: Date; to: Date },
        minAmount: number,
      ) =>
        livePaid(storeId, range)
          .filter((payment) => payment.amount >= minAmount)
          .map((payment) => payment.id),
    },
    suspicionRepository: {
      create: async (suspicion: Suspicion) => {
        if (matches(suspicion, failCreateFor)) {
          throw new Error('connection reset');
        }
        if (matches(suspicion, openedConcurrentlyFor)) {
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
  const raisedOf = (type: string) => raised().filter((suspicion) => suspicion.type === type);

  return { unitOfWork, raised, raisedOf, trail };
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

  function previous(
    status: 'OPEN' | 'CONFIRMED' | 'DISMISSED',
    windowEnd: Date,
    type: 'VOLUME' | 'ATYPICAL_AMOUNT' = 'VOLUME',
  ): Suspicion {
    return Suspicion.reconstitute({
      id: `previous-${type}-${status}`,
      storeId: 'store-1',
      type,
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
      failCreateFor: { storeId: 'store-1', type: 'VOLUME' },
    });

    const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

    expect(raised().map((suspicion) => suspicion.storeId)).toEqual(['store-2']);
    expect(result.failures).toEqual([
      { storeId: 'store-1', type: 'VOLUME', error: expect.stringContaining('connection reset') },
    ]);
  });

  it('skips, without a failure, a store another sweep raised for at the same time', async () => {
    const { unitOfWork, raised } = makeHarness({
      stores: [
        storeAt('store-1', StoreLiveStatus.APPROVED),
        storeAt('store-2', StoreLiveStatus.APPROVED),
      ],
      payments: [...recipe('store-1'), ...recipe('store-2')],
      openedConcurrentlyFor: { storeId: 'store-1', type: 'VOLUME' },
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

  describe('Valor atipico (ATYPICAL_AMOUNT)', () => {
    function paid(storeId: string, id: string, amount: number, at: Date): PaidPayment {
      return { id: `${storeId}-${id}`, storeId, environment: Environment.LIVE, amount, paidAt: at };
    }

    it('raises against the floor when a store with no history confirms one Pix of R$ 3.000', async () => {
      const { unitOfWork, raised, trail } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [paid('store-1', 'pix', 300_000, minutesAgo(20))],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      // R$ 3.000 is under the R$ 5.000 of the volume floor: only this type raises.
      expect(raised()).toHaveLength(1);
      expect(raised()[0].toObject()).toMatchObject({
        storeId: 'store-1',
        type: 'ATYPICAL_AMOUNT',
        status: 'OPEN',
        evidence: {
          measure: 300_000,
          storeAverage: 0,
          floor: 300_000,
          threshold: 300_000,
          reference: 'FLOOR',
          windowStart: new Date(NOW.getTime() - HOUR),
          windowEnd: NOW,
          paymentIds: ['store-1-pix'],
        },
      });
      expect(trail).toHaveLength(0);
    });

    /**
     * Thirty LIVE payments of R$ 800 paid in the 30 days before the window: an
     * average ticket of R$ 800 (80.000 cents), and 10 x that is R$ 8.000 --
     * above the R$ 3.000 floor, so the store's own ticket rules.
     */
    function ticketHistory(storeId: string, amounts = Array<number>(30).fill(80_000)) {
      const windowStart = NOW.getTime() - HOUR;
      return amounts.map((amount, day) =>
        paid(storeId, `history-${day}`, amount, new Date(windowStart - day * DAY - HOUR)),
      );
    }

    it('raises against the average ticket when 10 x it is above the floor', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...ticketHistory('store-1'),
          paid('store-1', 'big', 800_000, minutesAgo(30)),
          paid('store-1', 'usual', 80_000, minutesAgo(20)),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')).toHaveLength(1);
      expect(raisedOf('ATYPICAL_AMOUNT')[0].evidence).toMatchObject({
        measure: 800_000,
        storeAverage: 80_000,
        floor: 300_000,
        threshold: 800_000,
        reference: 'STORE_AVERAGE',
        paymentIds: ['store-1-big'],
      });
    });

    it('raises nothing one cent below 10 x the average ticket, even above the floor', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...ticketHistory('store-1'), paid('store-1', 'big', 799_999, minutesAgo(30))],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')).toHaveLength(0);
    });

    it('raises nothing for a store with no history one cent short of the floor', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [paid('store-1', 'pix', 299_999, minutesAgo(20))],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    /**
     * R$ 800, R$ 800 and R$ 800,01: 240.001 cents over 3 payments is an
     * average ticket of 80.000,33 cents, and 10 x it is 800.003,33. The rule
     * compares against that, not against 10 x the ticket rounded down.
     */
    const unevenTicket = [80_000, 80_000, 80_001];

    it('raises nothing under 10 x the unrounded ticket, even at 10 x the ticket rounded down', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...ticketHistory('store-1', unevenTicket),
          paid('store-1', 'big', 800_003, minutesAgo(30)),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')).toHaveLength(0);
    });

    it('stores the threshold rounded up to the cent, so the payment that raised reaches it', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...ticketHistory('store-1', unevenTicket),
          paid('store-1', 'big', 800_004, minutesAgo(30)),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')).toHaveLength(1);
      expect(raisedOf('ATYPICAL_AMOUNT')[0].evidence).toMatchObject({
        measure: 800_004,
        storeAverage: 80_000,
        threshold: 800_004,
        reference: 'STORE_AVERAGE',
      });
    });

    it('names the floor when 10 x the average ticket ties with it', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...ticketHistory('store-1', Array<number>(30).fill(30_000)),
          paid('store-1', 'big', 300_000, minutesAgo(30)),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')[0].evidence).toMatchObject({
        storeAverage: 30_000,
        threshold: 300_000,
        reference: 'FLOOR',
      });
    });

    it('keeps every payment of the window from the threshold up, not only the largest', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          paid('store-1', 'at-threshold', 300_000, minutesAgo(50)),
          paid('store-1', 'small', 100, minutesAgo(45)),
          paid('store-1', 'largest', 450_000, minutesAgo(40)),
          paid('store-1', 'just-under', 299_999, minutesAgo(30)),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('ATYPICAL_AMOUNT')).toHaveLength(1);
      expect(raisedOf('ATYPICAL_AMOUNT')[0].evidence).toMatchObject({
        measure: 450_000,
        threshold: 300_000,
        paymentIds: ['store-1-at-threshold', 'store-1-largest'],
      });
    });

    it('does not count a payment created and never paid', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          { id: 'unpaid', storeId: 'store-1', environment: Environment.LIVE, amount: 900_000 },
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count a TEST payment of an approved store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          { ...paid('store-1', 'pix', 300_000, minutesAgo(20)), environment: Environment.TEST },
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises no second one while one is open for the store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [paid('store-1', 'pix', 300_000, minutesAgo(20))],
        suspicions: [previous('OPEN', minutesAgo(90), 'ATYPICAL_AMOUNT')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count again a payment its last Suspicion already covered', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [paid('store-1', 'pix', 300_000, minutesAgo(40))],
        suspicions: [previous('DISMISSED', minutesAgo(25), 'ATYPICAL_AMOUNT')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });
  });

  describe('between types', () => {
    function pix(id: string, amount: number, minutes: number): PaidPayment {
      return {
        id: `store-1-${id}`,
        storeId: 'store-1',
        environment: Environment.LIVE,
        amount,
        paidAt: minutesAgo(minutes),
      };
    }

    /** Two Pix of R$ 3.000: R$ 6.000 of volume, and each one past R$ 3.000. */
    const twoBigPix = [pix('a', 300_000, 30), pix('b', 300_000, 20)];

    it('raises both types in the same sweep when the same movement fires both', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: twoBigPix,
      });

      const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(result.raised.map((suspicion) => suspicion.type).sort()).toEqual([
        'ATYPICAL_AMOUNT',
        'VOLUME',
      ]);
      expect(raisedOf('VOLUME')[0].evidence).toMatchObject({
        measure: 600_000,
        paymentIds: ['store-1-a', 'store-1-b'],
      });
      expect(raisedOf('ATYPICAL_AMOUNT')[0].evidence).toMatchObject({
        measure: 300_000,
        paymentIds: ['store-1-a', 'store-1-b'],
      });
    });

    it('an open Suspicion of one type does not keep the other from raising', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: twoBigPix,
        suspicions: [previous('OPEN', minutesAgo(90), 'VOLUME')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['ATYPICAL_AMOUNT']);
    });

    it("cuts the window by the last Suspicion of the same type only, not another type's", async () => {
      // The volume Suspicion's window ended 5 minutes ago and covered both Pix;
      // the atypical amount still sees them.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: twoBigPix,
        suspicions: [previous('DISMISSED', minutesAgo(5), 'VOLUME')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['ATYPICAL_AMOUNT']);
      expect(raised()[0].evidence.windowStart).toEqual(new Date(NOW.getTime() - HOUR));
    });

    it('records the failure of one type with store and type, and the other type still raises', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: twoBigPix,
        failCreateFor: { storeId: 'store-1', type: 'ATYPICAL_AMOUNT' },
      });

      const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['VOLUME']);
      expect(result.failures).toEqual([
        {
          storeId: 'store-1',
          type: 'ATYPICAL_AMOUNT',
          error: expect.stringContaining('connection reset'),
        },
      ]);
    });

    it('skips, without a failure, a type another sweep raised at the same time, and the other type still raises', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: twoBigPix,
        openedConcurrentlyFor: { storeId: 'store-1', type: 'VOLUME' },
      });

      const result = await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(result.failures).toEqual([]);
      expect(raised().map((suspicion) => suspicion.type)).toEqual(['ATYPICAL_AMOUNT']);
    });
  });
});
