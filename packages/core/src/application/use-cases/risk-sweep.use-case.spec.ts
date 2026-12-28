import { describe, expect, it } from 'vitest';
import { RiskSweepUseCase } from './risk-sweep.use-case';
import { Store } from '../../domain/entities/store.entity';
import { Suspicion } from '../../domain/entities/suspicion.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { Environment } from '../../domain/value-objects/environment.vo';
import { SuspicionAlreadyOpenError } from '../../domain/errors/suspicion-already-open.error';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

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
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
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
  /** Defaults to `paidAt`: paid right when created. */
  createdAt?: Date;
  /** Defaults to Pix. */
  paymentMethod?: 'PIX' | 'CREDIT_CARD';
  /** Only the card reads look at it: `FAILED` on a card is a Recusa. */
  status?: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'FAILED';
}

interface OpenedDispute {
  paymentId: string;
  storeId: string;
  environment: Environment;
  openedAt: Date;
  /** The port promises any status; the double keeps it to show it is ignored. */
  status: 'OPEN' | 'UNDER_REVIEW' | 'WON' | 'LOST';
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
  disputes = [],
  suspicions = [],
  failCreateFor,
  openedConcurrentlyFor,
}: {
  stores: Store[];
  payments?: PaidPayment[];
  disputes?: OpenedDispute[];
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
  const liveCreated = (storeId: string, range: { from: Date; to: Date }) =>
    payments.filter((payment) => {
      const createdAt = payment.createdAt ?? payment.paidAt;
      return (
        payment.storeId === storeId &&
        payment.environment === Environment.LIVE &&
        createdAt !== undefined &&
        createdAt >= range.from &&
        createdAt < range.to
      );
    });
  const liveCards = (storeId: string, range: { from: Date; to: Date }) =>
    liveCreated(storeId, range).filter((payment) => payment.paymentMethod === 'CREDIT_CARD');
  const liveOpened = (storeId: string, range: { from: Date; to: Date }) =>
    disputes.filter(
      (dispute) =>
        dispute.storeId === storeId &&
        dispute.environment === Environment.LIVE &&
        dispute.openedAt >= range.from &&
        dispute.openedAt < range.to,
    );
  const isDeclined = (payment: PaidPayment) => payment.status === 'FAILED';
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
      liveCreatedIdsBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        liveCreated(storeId, range).map((payment) => payment.id),
      liveCreatedCountBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        liveCreated(storeId, range).length,
      liveCardAttemptsBetween: async (storeId: string, range: { from: Date; to: Date }) => {
        const attempts = liveCards(storeId, range);
        return {
          attempts: attempts.length,
          declinedIds: attempts.filter(isDeclined).map((payment) => payment.id),
        };
      },
      liveCardAttemptSummaryBetween: async (storeId: string, range: { from: Date; to: Date }) => {
        const attempts = liveCards(storeId, range);
        return { attempts: attempts.length, declined: attempts.filter(isDeclined).length };
      },
      liveCardSalesCountBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        livePaid(storeId, range).filter((payment) => payment.paymentMethod === 'CREDIT_CARD')
          .length,
    },
    disputeRepository: {
      liveDisputedPaymentIdsBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        liveOpened(storeId, range).map((dispute) => dispute.paymentId),
      liveOpenedCountBetween: async (storeId: string, range: { from: Date; to: Date }) =>
        liveOpened(storeId, range).length,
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
    type:
      'VOLUME' | 'ATYPICAL_AMOUNT' | 'RAPID_PAYMENTS' | 'DECLINE_RATE' | 'DISPUTE_RATE' = 'VOLUME',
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
        sampleSize: null,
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

  describe('Transacoes rapidas (RAPID_PAYMENTS)', () => {
    /** `count` Pix created and never confirmed, one every 15 seconds up to now. */
    function burst(
      storeId: string,
      count: number,
      { environment = Environment.LIVE }: { environment?: Environment } = {},
    ): PaidPayment[] {
      return Array.from({ length: count }, (_, index) => ({
        id: `${storeId}-created-${index + 1}`,
        storeId,
        environment,
        amount: 1_000,
        createdAt: new Date(NOW.getTime() - (count - index) * 15 * 1000),
      }));
    }

    /**
     * `count` LIVE payments created in the 30 days before the window, spread
     * over it, in any status. The average per 10 minutes is `count / 4.320`.
     */
    function createdHistory(storeId: string, count: number): PaidPayment[] {
      const windowStart = NOW.getTime() - 10 * 60 * 1000;
      const span = 30 * DAY - 2000;
      return Array.from({ length: count }, (_, index) => ({
        id: `${storeId}-history-${index}`,
        storeId,
        environment: Environment.LIVE,
        amount: 1_000,
        createdAt: new Date(windowStart - 1000 - Math.floor((index * span) / count)),
      }));
    }

    it('raises against the floor when a store with no history creates 20 Pix in 10 minutes without confirming', async () => {
      const payments = burst('store-1', 20);
      const { unitOfWork, raised, trail } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments,
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].toObject()).toMatchObject({
        storeId: 'store-1',
        type: 'RAPID_PAYMENTS',
        status: 'OPEN',
        evidence: {
          // Hundredths of a payment (docs/adr/0012): 2000 is 20 payments.
          measure: 2000,
          storeAverage: 0,
          floor: 2000,
          threshold: 2000,
          reference: 'FLOOR',
          windowStart: minutesAgo(10),
          windowEnd: NOW,
          paymentIds: payments.map((payment) => payment.id),
        },
      });
      expect(trail).toHaveLength(0);
    });

    it('counts the payments created in the window in any status: pending, paid, expired or failed', async () => {
      // The status is in the id only: the port promises not to filter on it.
      const statuses = ['pending', 'paid', 'expired', 'failed'];
      const payments = Array.from({ length: 21 }, (_, index) => {
        const status = statuses[index % statuses.length];
        const createdAt = minutesAgo(9 - index * 0.4);
        return {
          id: `store-1-${status}-${index + 1}`,
          storeId: 'store-1',
          environment: Environment.LIVE,
          amount: 1_000,
          createdAt,
          paidAt: status === 'paid' ? createdAt : undefined,
        };
      });
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments,
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')).toHaveLength(1);
      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        measure: 2100,
        threshold: 2000,
        paymentIds: payments.map((payment) => payment.id),
      });
    });

    it('raises nothing for a store with no history one payment short of the floor', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: burst('store-1', 19),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count a payment created before the window', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...burst('store-1', 19),
          {
            id: 'store-1-older',
            storeId: 'store-1',
            environment: Environment.LIVE,
            amount: 1_000,
            createdAt: minutesAgo(11),
          },
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    /**
     * 25.920 payments in the 30 days before the window: 6 per 10 minutes, and
     * 5 x that is 30 payments -- above the floor of 20, so the store's own
     * average rules.
     */
    it('raises against the store average when 5 x its average per 10 minutes is above the floor', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 25_920), ...burst('store-1', 30)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')).toHaveLength(1);
      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        measure: 3000,
        storeAverage: 600,
        floor: 2000,
        threshold: 3000,
        reference: 'STORE_AVERAGE',
      });
    });

    it('raises nothing one payment below 5 x the store average, even above the floor', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 25_920), ...burst('store-1', 29)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')).toHaveLength(0);
    });

    /**
     * One more payment of history: 25.921 / 4.320 is 6,0002 per 10 minutes,
     * stored as 600, and 5 x it is 30,001 payments. The rule compares against
     * that, not against 5 x the average rounded down (30 payments).
     */
    it('raises nothing under 5 x the unrounded average, even at 5 x the average rounded down', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 25_921), ...burst('store-1', 30)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')).toHaveLength(0);
    });

    it('stores the threshold rounded up to the hundredth, so the count that raised reaches it', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 25_921), ...burst('store-1', 31)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')).toHaveLength(1);
      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        measure: 3100,
        storeAverage: 600,
        threshold: 3001,
        reference: 'STORE_AVERAGE',
      });
    });

    it('stores an average of 0,69 payment per 10 minutes as 69, in hundredths', async () => {
      // 2.981 payments over 4.320 slots: 0,6900... per 10 minutes.
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 2_981), ...burst('store-1', 20)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        measure: 2000,
        storeAverage: 69,
        floor: 2000,
        threshold: 2000,
        reference: 'FLOOR',
      });
    });

    it('names the floor when 5 x the store average ties with it', async () => {
      // 17.280 payments: 4 per 10 minutes, and 5 x 4 is the floor of 20.
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...createdHistory('store-1', 17_280), ...burst('store-1', 20)],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        storeAverage: 400,
        threshold: 2000,
        reference: 'FLOOR',
      });
    });

    it('does not count TEST payments of an approved store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: burst('store-1', 20, { environment: Environment.TEST }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises no second one while one is open for the store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: burst('store-1', 20),
        suspicions: [previous('OPEN', minutesAgo(30), 'RAPID_PAYMENTS')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count again the payments its last Suspicion already covered', async () => {
      // The burst runs from 300 seconds ago up to now; the last Suspicion's
      // window ended 3 minutes ago, so only the 11 created after it count.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: burst('store-1', 20),
        suspicions: [previous('DISMISSED', minutesAgo(3), 'RAPID_PAYMENTS')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises again after the resolution when the burst went on past the previous window', async () => {
      const payments = burst('store-1', 20);
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments,
        // The last window ended 8 minutes ago, before the whole burst.
        suspicions: [previous('CONFIRMED', minutesAgo(8), 'RAPID_PAYMENTS')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({
        measure: 2000,
        windowStart: minutesAgo(8),
        paymentIds: payments.map((payment) => payment.id),
      });
    });
  });

  describe('Taxa de Recusa (DECLINE_RATE)', () => {
    /**
     * `declined` declined and `approved` approved LIVE cards, one a minute up
     * to now, the Recusas first. An approved card is paid when created.
     */
    function cards(
      storeId: string,
      {
        declined,
        approved = 0,
        environment = Environment.LIVE,
        secondsApart = 60,
      }: { declined: number; approved?: number; environment?: Environment; secondsApart?: number },
    ): PaidPayment[] {
      const total = declined + approved;
      return Array.from({ length: total }, (_, index) => {
        const createdAt = new Date(NOW.getTime() - (total - index) * secondsApart * 1000);
        const isRecusa = index < declined;
        return {
          id: `${storeId}-${isRecusa ? 'declined' : 'approved'}-${index + 1}`,
          storeId,
          environment,
          amount: 10_000,
          createdAt,
          paymentMethod: 'CREDIT_CARD',
          status: isRecusa ? 'FAILED' : 'CONFIRMED',
          paidAt: isRecusa ? undefined : createdAt,
        };
      });
    }

    /** The ids of the Recusas among `payments`. */
    function declinedIds(payments: PaidPayment[]): string[] {
      return payments.filter((payment) => payment.status === 'FAILED').map((payment) => payment.id);
    }

    it('raises against the floor when a store with no history declines 7 of 10 LIVE cards in the hour', async () => {
      const payments = cards('store-1', { declined: 7, approved: 3 });
      const { unitOfWork, raised, trail } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments,
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].toObject()).toMatchObject({
        storeId: 'store-1',
        type: 'DECLINE_RATE',
        status: 'OPEN',
        evidence: {
          // Basis points (docs/adr/0014): 7000 is 70%, 5000 is 50%.
          measure: 7000,
          storeAverage: 0,
          floor: 5000,
          threshold: 5000,
          reference: 'FLOOR',
          sampleSize: 10,
          windowStart: new Date(NOW.getTime() - HOUR),
          windowEnd: NOW,
          paymentIds: declinedIds(payments),
        },
      });
      expect(trail).toHaveLength(0);
    });

    it('raises nothing with 9 attempts in the window, even all of them declined', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 9 }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises at exactly 10 attempts, all of them declined', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 10 }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 10_000,
        sampleSize: 10,
      });
    });

    it('raises nothing under half declined for a store with no history', async () => {
      // 4 of 10 is 4000: under the floor of 5000.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 4, approved: 6 }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises at exactly half declined, the floor, for a store with no history', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 5, approved: 5 }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 5000,
        threshold: 5000,
        reference: 'FLOOR',
      });
    });

    /** A Pix of the store in the window, in the given status, never paid. */
    function pix(storeId: string, id: string, status: 'FAILED' | 'EXPIRED'): PaidPayment {
      return {
        id: `${storeId}-pix-${id}`,
        storeId,
        environment: Environment.LIVE,
        amount: 10_000,
        createdAt: minutesAgo(30),
        paymentMethod: 'PIX',
        status,
      };
    }

    it('does not count a failed or expired Pix as an attempt nor as a Recusa', async () => {
      // 9 declined cards and two Pix that never went through: 11 payments,
      // but only 9 card attempts.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cards('store-1', { declined: 9 }),
          pix('store-1', 'failed', 'FAILED'),
          pix('store-1', 'expired', 'EXPIRED'),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('keeps the Pix out of the measure, the sample and the payments', async () => {
      const payments = cards('store-1', { declined: 7, approved: 3 });
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...payments,
          pix('store-1', 'failed-1', 'FAILED'),
          pix('store-1', 'failed-2', 'FAILED'),
          pix('store-1', 'expired', 'EXPIRED'),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 7000,
        sampleSize: 10,
        paymentIds: declinedIds(payments),
      });
    });

    it('does not count TEST cards of an approved store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 10, environment: Environment.TEST }),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count a card created before the window', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cards('store-1', { declined: 9 }),
          {
            id: 'store-1-older',
            storeId: 'store-1',
            environment: Environment.LIVE,
            amount: 10_000,
            createdAt: minutesAgo(61),
            paymentMethod: 'CREDIT_CARD',
            status: 'FAILED',
          },
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    /**
     * `attempts` LIVE cards in the 30 days before the window, `declined` of
     * them declined, spread over it.
     */
    function cardHistory(storeId: string, attempts: number, declined: number): PaidPayment[] {
      const windowStart = NOW.getTime() - HOUR;
      const span = 30 * DAY - 2000;
      return Array.from({ length: attempts }, (_, index) => {
        const createdAt = new Date(windowStart - 1000 - Math.floor((index * span) / attempts));
        const isRecusa = index < declined;
        return {
          id: `${storeId}-history-${index}`,
          storeId,
          environment: Environment.LIVE,
          amount: 10_000,
          createdAt,
          paymentMethod: 'CREDIT_CARD',
          status: isRecusa ? 'FAILED' : 'CONFIRMED',
          paidAt: isRecusa ? undefined : createdAt,
        };
      });
    }

    it('raises against the store average when 2 x its decline rate is above the floor', async () => {
      // 30% declined over 100 attempts in the history: 2 x 3000 is 6000.
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 100, 30),
          ...cards('store-1', { declined: 6, approved: 4 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')).toHaveLength(1);
      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 6000,
        storeAverage: 3000,
        floor: 5000,
        threshold: 6000,
        reference: 'STORE_AVERAGE',
        sampleSize: 10,
      });
    });

    it('raises nothing below 2 x the store rate, even above the floor', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        // 11 of 20 is 5500: past the floor, under 6000.
        payments: [
          ...cardHistory('store-1', 100, 30),
          ...cards('store-1', { declined: 11, approved: 9 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    /**
     * 10 of 30 declined in the history: 3333,33 basis points, stored as 3333,
     * and 2 x it is 6666,67. 10 of 15 in the window is 6666 -- exactly 2 x
     * the rate rounded down, and still under the unrounded threshold.
     */
    it('raises nothing under 2 x the unrounded rate, even at 2 x the rate rounded down', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 30, 10),
          ...cards('store-1', { declined: 10, approved: 5 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('stores the threshold rounded up to the basis point, so the rate that raised reaches it', async () => {
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 30, 10),
          ...cards('store-1', { declined: 9, approved: 3 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 7500,
        storeAverage: 3333,
        threshold: 6667,
        reference: 'STORE_AVERAGE',
      });
    });

    it('names the floor when 2 x the store rate ties with it', async () => {
      // 25% declined in the history: 2 x 2500 is the floor of 5000.
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 40, 10),
          ...cards('store-1', { declined: 5, approved: 5 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        storeAverage: 2500,
        threshold: 5000,
        reference: 'FLOOR',
      });
    });

    it('ignores a history of fewer than 10 attempts, so the floor rules', async () => {
      // 9 of 9 declined before the window would put the threshold at 200%.
      const { unitOfWork, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 9, 9),
          ...cards('store-1', { declined: 5, approved: 5 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({
        measure: 5000,
        storeAverage: 0,
        threshold: 5000,
        reference: 'FLOOR',
      });
    });

    it('takes a history of exactly 10 attempts into account', async () => {
      // 4 of 10 declined: 2 x 4000 is 8000, so 7 of 10 in the window is short.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [
          ...cardHistory('store-1', 10, 4),
          ...cards('store-1', { declined: 7, approved: 3 }),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('never raises for a store that lives above half declined: its threshold passes 100%', async () => {
      // 60% declined in the history: the threshold is 12000, and 10 of 10 is 10000.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: [...cardHistory('store-1', 100, 60), ...cards('store-1', { declined: 10 })],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises no second one while one is open for the store', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 7, approved: 3 }),
        suspicions: [previous('OPEN', minutesAgo(90), 'DECLINE_RATE')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('does not count again the attempts its last Suspicion already covered', async () => {
      // One attempt a minute over the last 10 minutes; the last window ended
      // 5 and a half minutes ago, so only 5 attempts are left: under the sample.
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 10 }),
        suspicions: [previous('DISMISSED', minutesAgo(5.5), 'DECLINE_RATE')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(0);
    });

    it('raises again after the resolution when the attempts went on past the previous window', async () => {
      const payments = cards('store-1', { declined: 7, approved: 3 });
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments,
        // The last window ended 20 minutes ago, before every attempt.
        suspicions: [previous('CONFIRMED', minutesAgo(20), 'DECLINE_RATE')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({
        measure: 7000,
        sampleSize: 10,
        windowStart: minutesAgo(20),
        paymentIds: declinedIds(payments),
      });
    });

    it('leaves the sample size empty in every other type', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: recipe('store-1'),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['VOLUME']);
      expect(raised()[0].toObject().evidence.sampleSize).toBeNull();
    });

    /**
     * Card testing in a hurry: 20 cards in 8 minutes and 20 seconds, 14 of
     * them declined. Past the floor of rapid payments too; the 6 approved
     * cards (R$ 600) stay under volume and atypical amount.
     */
    const hurried = () => cards('store-1', { declined: 14, approved: 6, secondsApart: 25 });

    it('raises decline rate and rapid payments in the same sweep when the same card testing passes both', async () => {
      const { unitOfWork, raised, raisedOf } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: hurried(),
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(
        raised()
          .map((suspicion) => suspicion.type)
          .sort(),
      ).toEqual(['DECLINE_RATE', 'RAPID_PAYMENTS']);
      expect(raisedOf('DECLINE_RATE')[0].evidence).toMatchObject({ measure: 7000, sampleSize: 20 });
      expect(raisedOf('RAPID_PAYMENTS')[0].evidence).toMatchObject({
        measure: 2000,
        sampleSize: null,
      });
    });

    it('an open rapid payments Suspicion does not keep decline rate from raising, nor the reverse', async () => {
      const openRapid = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: hurried(),
        suspicions: [previous('OPEN', minutesAgo(30), 'RAPID_PAYMENTS')],
      });
      const openDecline = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: hurried(),
        suspicions: [previous('OPEN', minutesAgo(90), 'DECLINE_RATE')],
      });

      await new RiskSweepUseCase(openRapid.unitOfWork).execute({ now: NOW });
      await new RiskSweepUseCase(openDecline.unitOfWork).execute({ now: NOW });

      expect(openRapid.raised().map((suspicion) => suspicion.type)).toEqual(['DECLINE_RATE']);
      expect(openDecline.raised().map((suspicion) => suspicion.type)).toEqual(['RAPID_PAYMENTS']);
    });

    it("cuts the window by its own last Suspicion only, not another type's", async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: cards('store-1', { declined: 7, approved: 3 }),
        suspicions: [
          previous('DISMISSED', minutesAgo(1), 'VOLUME'),
          previous('CONFIRMED', minutesAgo(1), 'RAPID_PAYMENTS'),
        ],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['DECLINE_RATE']);
      expect(raised()[0].evidence.windowStart).toEqual(new Date(NOW.getTime() - HOUR));
    });
  });

  describe('Indice de Disputa (DISPUTE_RATE)', () => {
    const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

    /** `count` LIVE cards of R$ 100 approved `days` ago, out of every hourly window. */
    function sales(
      count: number,
      { days = 10, ...overrides }: { days?: number } & Partial<PaidPayment> = {},
    ): PaidPayment[] {
      return Array.from({ length: count }, (_, index) => ({
        id: `sale-${days}-${index + 1}`,
        storeId: 'store-1',
        environment: Environment.LIVE,
        amount: 10_000,
        paidAt: daysAgo(days),
        paymentMethod: 'CREDIT_CARD',
        status: 'CONFIRMED',
        ...overrides,
      }));
    }

    /** `count` LIVE Disputas opened `days` ago. */
    function disputes(
      count: number,
      { days = 2, ...overrides }: { days?: number } & Partial<OpenedDispute> = {},
    ): OpenedDispute[] {
      return Array.from({ length: count }, (_, index) => ({
        paymentId: `disputed-${days}-${index + 1}`,
        storeId: 'store-1',
        environment: Environment.LIVE,
        openedAt: daysAgo(days),
        status: 'OPEN',
        ...overrides,
      }));
    }

    async function sweep(movement: {
      payments?: PaidPayment[];
      disputes?: OpenedDispute[];
      suspicions?: Suspicion[];
    }) {
      const harness = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        ...movement,
      });
      await new RiskSweepUseCase(harness.unitOfWork).execute({ now: NOW });
      return harness;
    }

    it('raises with 3 Disputas over 10 cards approved in 30 days', async () => {
      const { raised, trail } = await sweep({ payments: sales(10), disputes: disputes(3) });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].toObject()).toMatchObject({
        storeId: 'store-1',
        type: 'DISPUTE_RATE',
        status: 'OPEN',
        evidence: {
          // Basis points: 3000 is 30%, 150 is 1,5%.
          measure: 3000,
          storeAverage: 0,
          floor: 150,
          threshold: 150,
          reference: 'FLOOR',
          sampleSize: 10,
          windowStart: daysAgo(30),
          windowEnd: NOW,
          paymentIds: ['disputed-2-1', 'disputed-2-2', 'disputed-2-3'],
        },
      });
      expect(trail).toHaveLength(0);
    });

    it('raises nothing with 2 Disputas, whatever the rate', async () => {
      const { raised } = await sweep({ payments: sales(2), disputes: disputes(2) });

      expect(raised()).toHaveLength(0);
    });

    it('raises with 3 Disputas over 200 sales, exactly the floor', async () => {
      const { raised } = await sweep({ payments: sales(200), disputes: disputes(3) });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({ measure: 150, sampleSize: 200 });
    });

    it('raises nothing with 3 Disputas over 201 sales', async () => {
      const { raised } = await sweep({ payments: sales(201), disputes: disputes(3) });

      expect(raised()).toHaveLength(0);
    });

    it('reads 100% when the store sold nothing in the 30 days', async () => {
      // The store that sold, withdrew and vanished: its sales are older.
      const { raised } = await sweep({
        payments: sales(20, { days: 40 }),
        disputes: disputes(3),
      });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({ measure: 10_000, sampleSize: 0 });
    });

    it('never reads more than 100%, with more Disputas than sales', async () => {
      const { raised } = await sweep({ payments: sales(2), disputes: disputes(5) });

      expect(raised()[0].evidence).toMatchObject({ measure: 10_000, sampleSize: 2 });
    });

    it('counts a Disputa in any status, won included', async () => {
      const { raised } = await sweep({
        payments: sales(10),
        disputes: [
          ...disputes(1, { days: 3, status: 'WON' }),
          ...disputes(1, { days: 2, status: 'LOST' }),
          ...disputes(1, { days: 1, status: 'UNDER_REVIEW' }),
        ],
      });

      expect(raised()[0].evidence.measure).toBe(3000);
    });

    it('counts neither TEST Disputas nor TEST sales', async () => {
      const onlyTwoLive = await sweep({
        payments: sales(10),
        disputes: [...disputes(2), ...disputes(5, { days: 1, environment: Environment.TEST })],
      });
      const testSales = await sweep({
        payments: [...sales(10), ...sales(500, { days: 5, environment: Environment.TEST })],
        disputes: disputes(3),
      });

      expect(onlyTwoLive.raised()).toHaveLength(0);
      expect(testSales.raised()[0].evidence).toMatchObject({ measure: 3000, sampleSize: 10 });
    });

    it('does not count Pix nor declined cards as sales', async () => {
      const { raised } = await sweep({
        payments: [
          ...sales(10),
          ...sales(500, { days: 5, paymentMethod: 'PIX' }),
          ...sales(5, { days: 6, paidAt: undefined, createdAt: daysAgo(6), status: 'FAILED' }),
        ],
        disputes: disputes(3),
      });

      expect(raised()[0].evidence).toMatchObject({ measure: 3000, sampleSize: 10 });
    });

    it('counts a Disputa by its opening, and not one opened before the window', async () => {
      const { raised } = await sweep({
        payments: sales(10),
        disputes: [...disputes(2), ...disputes(1, { days: 31 })],
      });

      expect(raised()).toHaveLength(0);
    });

    it('keeps the high average of the store in the evidence without raising the threshold', async () => {
      const { raised } = await sweep({
        // 60 to 31 days ago: 8 Disputas over 100 sales, 8%. In the window, 2%.
        payments: [...sales(100, { days: 45 }), ...sales(150)],
        disputes: [...disputes(8, { days: 40 }), ...disputes(3)],
      });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({
        measure: 200,
        storeAverage: 800,
        floor: 150,
        threshold: 150,
        reference: 'FLOOR',
      });
    });

    it('takes the average with no minimum sample, 100% when the history has no sales', async () => {
      const { raised } = await sweep({
        payments: sales(10),
        disputes: [...disputes(1, { days: 40 }), ...disputes(3)],
      });

      expect(raised()[0].evidence.storeAverage).toBe(10_000);
    });

    it('does not count again the Disputas its last Suspicion already covered', async () => {
      const { raised } = await sweep({
        payments: sales(10),
        disputes: [...disputes(3, { days: 5 }), ...disputes(2, { days: 1 })],
        suspicions: [previous('DISMISSED', daysAgo(3), 'DISPUTE_RATE')],
      });

      expect(raised()).toHaveLength(0);
    });

    it('after a Suspicion, divides the new Disputas by the sales of the 30 whole days', async () => {
      // 180 sales before the cut and 20 after it: 3 in 200 is 1,5%, not 15%.
      const { raised } = await sweep({
        payments: [...sales(180, { days: 20 }), ...sales(20, { days: 1 })],
        disputes: [...disputes(4, { days: 5 }), ...disputes(3, { days: 1 })],
        suspicions: [previous('CONFIRMED', daysAgo(3), 'DISPUTE_RATE')],
      });

      expect(raised()).toHaveLength(1);
      expect(raised()[0].evidence).toMatchObject({
        measure: 150,
        sampleSize: 200,
        windowStart: daysAgo(3),
        paymentIds: ['disputed-1-1', 'disputed-1-2', 'disputed-1-3'],
      });
    });

    it('after a Suspicion, 3 new Disputas over 1.000 sales a month raise nothing', async () => {
      const { raised } = await sweep({
        payments: [...sales(900, { days: 20 }), ...sales(100, { days: 1 })],
        disputes: disputes(3, { days: 1 }),
        suspicions: [previous('DISMISSED', daysAgo(3), 'DISPUTE_RATE')],
      });

      expect(raised()).toHaveLength(0);
    });

    it('raises no second one while one is open for the store', async () => {
      const { raised } = await sweep({
        payments: sales(10),
        disputes: disputes(3),
        suspicions: [previous('OPEN', daysAgo(10), 'DISPUTE_RATE')],
      });

      expect(raised()).toHaveLength(0);
    });

    it('neither silences the other types nor is silenced by them', async () => {
      const movement = { payments: [...recipe('store-1'), ...sales(10)], disputes: disputes(3) };
      const both = await sweep(movement);
      const openVolume = await sweep({
        ...movement,
        suspicions: [previous('OPEN', minutesAgo(1), 'VOLUME')],
      });
      const openDispute = await sweep({
        ...movement,
        suspicions: [previous('OPEN', minutesAgo(1), 'DISPUTE_RATE')],
      });

      const types = (harness: typeof both) =>
        harness
          .raised()
          .map((suspicion) => suspicion.type)
          .sort();
      expect(types(both)).toEqual(['DISPUTE_RATE', 'VOLUME']);
      expect(types(openVolume)).toEqual(['DISPUTE_RATE']);
      expect(openVolume.raised()[0].evidence.windowStart).toEqual(daysAgo(30));
      expect(types(openDispute)).toEqual(['VOLUME']);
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

    /** 20 Pix of R$ 250 paid as created: R$ 5.000 of volume and 20 created. */
    const paidBurst = Array.from({ length: 20 }, (_, index) =>
      pix(`burst-${index + 1}`, 25_000, 9 - index * 0.4),
    );

    it('raises volume and rapid payments in the same sweep when the same burst fires both', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: paidBurst,
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(
        raised()
          .map((suspicion) => suspicion.type)
          .sort(),
      ).toEqual(['RAPID_PAYMENTS', 'VOLUME']);
    });

    it('an open rapid payments Suspicion does not keep volume from raising, nor the reverse', async () => {
      const openRapid = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: paidBurst,
        suspicions: [previous('OPEN', minutesAgo(30), 'RAPID_PAYMENTS')],
      });
      const openVolume = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: paidBurst,
        suspicions: [previous('OPEN', minutesAgo(90), 'VOLUME')],
      });

      await new RiskSweepUseCase(openRapid.unitOfWork).execute({ now: NOW });
      await new RiskSweepUseCase(openVolume.unitOfWork).execute({ now: NOW });

      expect(openRapid.raised().map((suspicion) => suspicion.type)).toEqual(['VOLUME']);
      expect(openVolume.raised().map((suspicion) => suspicion.type)).toEqual(['RAPID_PAYMENTS']);
    });

    it('a resolved volume Suspicion does not cut the rapid payments window', async () => {
      const { unitOfWork, raised } = makeHarness({
        stores: [storeAt('store-1', StoreLiveStatus.APPROVED)],
        payments: paidBurst,
        suspicions: [previous('DISMISSED', minutesAgo(1), 'VOLUME')],
      });

      await new RiskSweepUseCase(unitOfWork).execute({ now: NOW });

      expect(raised().map((suspicion) => suspicion.type)).toEqual(['RAPID_PAYMENTS']);
      expect(raised()[0].evidence.windowStart).toEqual(minutesAgo(10));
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
