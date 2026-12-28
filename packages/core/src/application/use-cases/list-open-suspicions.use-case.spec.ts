import { describe, expect, it } from 'vitest';
import { ListOpenSuspicionsUseCase } from './list-open-suspicions.use-case';
import { Store } from '../../domain/entities/store.entity';
import { Suspicion } from '../../domain/entities/suspicion.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

function store(id: string, name: string): Store {
  return Store.reconstitute({
    id,
    merchantId: `merchant-${id}`,
    name,
    slug: id,
    isActive: true,
    liveStatus: StoreLiveStatus.APPROVED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

function openSuspicion(id: string, storeId: string, raisedAt: string): Suspicion {
  return Suspicion.reconstitute({
    id,
    storeId,
    type: 'VOLUME',
    status: 'OPEN',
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
    createdAt: new Date(raisedAt),
  });
}

function makeHarness(open: Suspicion[], stores: Store[]) {
  const trail: unknown[] = [];
  const pages: Array<{ limit: number; offset: number }> = [];
  const repos = {
    suspicionRepository: {
      listOpen: async (page: { limit: number; offset: number }) => {
        pages.push(page);
        return open.slice(page.offset, page.offset + page.limit);
      },
      countOpen: async () => open.length,
    },
    storeRepository: {
      findByIds: async (ids: string[]) => stores.filter((s) => ids.includes(s.id)),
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

describe('ListOpenSuspicionsUseCase', () => {
  const stores = [store('store-1', 'Atelie Corvo'), store('store-2', 'Casa Lume')];
  const open = [
    openSuspicion('s-1', 'store-1', '2026-12-06T15:00:00.000Z'),
    openSuspicion('s-2', 'store-2', '2026-12-06T15:05:00.000Z'),
    openSuspicion('s-3', 'store-1', '2026-12-06T15:10:00.000Z'),
  ];

  it('reads a page of open Suspicions with the store beside each one and the total', async () => {
    const { unitOfWork } = makeHarness(open, stores);

    const result = await new ListOpenSuspicionsUseCase(unitOfWork).execute({
      limit: 2,
      offset: 0,
    });

    expect(result.total).toBe(3);
    expect(result.limit).toBe(2);
    expect(result.offset).toBe(0);
    expect(result.data.map((item) => [item.id, item.store.name])).toEqual([
      ['s-1', 'Atelie Corvo'],
      ['s-2', 'Casa Lume'],
    ]);
    expect(result.data[0]).toMatchObject({
      type: 'VOLUME',
      status: 'OPEN',
      store: { id: 'store-1', name: 'Atelie Corvo', slug: 'store-1' },
      evidence: { reference: 'FLOOR', paymentIds: ['p1', 'p2', 'p3', 'p4', 'p5'] },
    });
  });

  it('clamps the page like the queue and the trail', async () => {
    const { unitOfWork, pages } = makeHarness(open, stores);

    await new ListOpenSuspicionsUseCase(unitOfWork).execute({ limit: 1000, offset: -5 });
    await new ListOpenSuspicionsUseCase(unitOfWork).execute();

    expect(pages).toEqual([
      { limit: 100, offset: 0 },
      { limit: 50, offset: 0 },
    ]);
  });

  it('is a pure read: listing writes nothing on the trail', async () => {
    const { unitOfWork, trail } = makeHarness(open, stores);

    await new ListOpenSuspicionsUseCase(unitOfWork).execute();

    expect(trail).toHaveLength(0);
  });
});
