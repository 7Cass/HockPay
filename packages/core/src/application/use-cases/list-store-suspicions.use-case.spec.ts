import { describe, expect, it } from 'vitest';
import { ListStoreSuspicionsUseCase } from './list-store-suspicions.use-case';
import { Suspicion, SuspicionStatus } from '../../domain/entities/suspicion.entity';

function suspicion(
  id: string,
  storeId: string,
  raisedAt: string,
  resolution: {
    status: SuspicionStatus;
    reason?: string;
    resolvedBy?: string;
    resolvedAt?: string;
  } = {
    status: 'OPEN',
  },
): Suspicion {
  return Suspicion.reconstitute({
    id,
    storeId,
    type: 'VOLUME',
    status: resolution.status,
    evidence: {
      measure: 500_000,
      storeAverage: 0,
      floor: 500_000,
      threshold: 500_000,
      reference: 'FLOOR',
      windowStart: new Date('2026-12-06T14:00:00.000Z'),
      windowEnd: new Date('2026-12-06T15:00:00.000Z'),
      paymentIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
      sampleSize: null,
    },
    reason: resolution.reason,
    resolvedBy: resolution.resolvedBy,
    resolvedAt: resolution.resolvedAt ? new Date(resolution.resolvedAt) : undefined,
    createdAt: new Date(raisedAt),
  });
}

/**
 * The repository double keeps the port's promise: the store's Suspicions, in
 * any state, newest first. The use case must hand that order out untouched.
 */
function makeHarness(all: Suspicion[]) {
  const trail: unknown[] = [];
  const pages: Array<{ storeId: string; limit: number; offset: number }> = [];
  const ofStore = (storeId: string) =>
    all
      .filter((s) => s.storeId === storeId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const repos = {
    suspicionRepository: {
      listByStore: async (page: { storeId: string; limit: number; offset: number }) => {
        pages.push(page);
        return ofStore(page.storeId).slice(page.offset, page.offset + page.limit);
      },
      countByStore: async (storeId: string) => ofStore(storeId).length,
    },
    operatorAuditLogRepository: {
      append: async (line: unknown) => {
        trail.push(line);
      },
    },
  };
  const unitOfWork = { execute: async (work: any) => work(repos) } as any;
  return { unitOfWork, trail, pages };
}

describe('ListStoreSuspicionsUseCase', () => {
  const all = [
    suspicion('s-old', 'store-1', '2026-12-01T10:00:00.000Z', {
      status: 'DISMISSED',
      reason: 'Black Friday, pico esperado.',
      resolvedBy: 'operator-1',
      resolvedAt: '2026-12-01T11:00:00.000Z',
    }),
    suspicion('s-other-store', 'store-2', '2026-12-05T10:00:00.000Z'),
    suspicion('s-new', 'store-1', '2026-12-06T15:00:00.000Z'),
    suspicion('s-mid', 'store-1', '2026-12-03T09:00:00.000Z', {
      status: 'CONFIRMED',
      reason: 'Pico sem lastro.',
      resolvedBy: 'operator-2',
      resolvedAt: '2026-12-03T10:00:00.000Z',
    }),
  ];

  it("reads the store's Suspicions, open and resolved, newest first, with the total", async () => {
    const { unitOfWork } = makeHarness(all);

    const result = await new ListStoreSuspicionsUseCase(unitOfWork).execute({
      storeId: 'store-1',
    });

    expect(result.total).toBe(3);
    expect(result.data.map((item) => [item.id, item.status])).toEqual([
      ['s-new', 'OPEN'],
      ['s-mid', 'CONFIRMED'],
      ['s-old', 'DISMISSED'],
    ]);
    expect(result.data[0]).toMatchObject({
      reason: null,
      resolvedBy: null,
      resolvedAt: null,
      evidence: { reference: 'FLOOR', paymentIds: ['p1', 'p2', 'p3', 'p4', 'p5'] },
    });
    expect(result.data[2]).toMatchObject({
      reason: 'Black Friday, pico esperado.',
      resolvedBy: 'operator-1',
      resolvedAt: new Date('2026-12-01T11:00:00.000Z'),
    });
  });

  it('pages with offset and limit, the total counting every page', async () => {
    const { unitOfWork } = makeHarness(all);

    const result = await new ListStoreSuspicionsUseCase(unitOfWork).execute({
      storeId: 'store-1',
      limit: 1,
      offset: 1,
    });

    expect(result).toMatchObject({ total: 3, limit: 1, offset: 1 });
    expect(result.data.map((item) => item.id)).toEqual(['s-mid']);
  });

  it('clamps the page like the queue and the trail', async () => {
    const { unitOfWork, pages } = makeHarness(all);

    await new ListStoreSuspicionsUseCase(unitOfWork).execute({
      storeId: 'store-1',
      limit: 1000,
      offset: -5,
    });
    await new ListStoreSuspicionsUseCase(unitOfWork).execute({ storeId: 'store-1' });

    expect(pages).toEqual([
      { storeId: 'store-1', limit: 100, offset: 0 },
      { storeId: 'store-1', limit: 50, offset: 0 },
    ]);
  });

  it('is a pure sub-read: listing writes nothing on the trail', async () => {
    const { unitOfWork, trail } = makeHarness(all);

    await new ListStoreSuspicionsUseCase(unitOfWork).execute({ storeId: 'store-1' });

    expect(trail).toHaveLength(0);
  });
});
