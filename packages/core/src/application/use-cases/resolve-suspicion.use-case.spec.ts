import { describe, expect, it } from 'vitest';
import { ResolveSuspicionUseCase } from './resolve-suspicion.use-case';
import { Suspicion, SuspicionStatus } from '../../domain/entities/suspicion.entity';
import { OPERATOR_AUDIT_ACTION } from '../../domain/entities/operator-audit-log.entity';
import { OperatorDecisionReasonRequiredError } from '../../domain/errors/operator-decision-reason-required.error';
import { InvalidSuspicionTransitionError } from '../../domain/errors/invalid-suspicion-transition.error';
import { SuspicionNotFoundError } from '../../domain/errors/suspicion-not-found.error';
import { Store } from '../../domain/entities/store.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

function suspicionAt(status: SuspicionStatus, storeId = 'store-1'): Suspicion {
  return Suspicion.reconstitute({
    id: 'suspicion-1',
    storeId,
    type: 'VOLUME',
    status,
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
    createdAt: new Date('2026-12-06T15:00:00.000Z'),
  });
}

/**
 * In-memory doubles where a transaction is real enough to matter: what the
 * work writes is staged, and only lands if the work returns. A throw rolls the
 * Suspicion and the trail back together.
 */
function makeHarness(stored: Suspicion | null, storeLiveStatus = StoreLiveStatus.APPROVED) {
  const store = Store.reconstitute({
    id: stored?.storeId ?? 'store-1',
    merchantId: 'merchant-1',
    name: 'Atelie Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus: storeLiveStatus,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });

  const db = {
    suspicion: stored ? stored.toObject() : null,
    trail: [] as any[],
  };

  const unitOfWork = {
    execute: async (work: any) => {
      const staged = { suspicion: db.suspicion, trail: [...db.trail] };
      const repos = {
        suspicionRepository: {
          findById: async (id: string) =>
            staged.suspicion && staged.suspicion.id === id
              ? Suspicion.reconstitute({
                  ...staged.suspicion,
                  reason: staged.suspicion.reason ?? undefined,
                  resolvedBy: staged.suspicion.resolvedBy ?? undefined,
                  resolvedAt: staged.suspicion.resolvedAt ?? undefined,
                })
              : null,
          // Conditional on OPEN, like the UPDATE ... WHERE status = 'OPEN'.
          resolve: async (suspicion: Suspicion) => {
            if (!staged.suspicion || staged.suspicion.status !== 'OPEN') return false;
            staged.suspicion = suspicion.toObject();
            return true;
          },
        },
        storeRepository: {
          findById: async () => store,
          findByIdForUpdate: async () => store,
        },
        operatorAuditLogRepository: {
          append: async (line: any) => {
            staged.trail.push(line);
          },
        },
      };
      const result = await work(repos);
      db.suspicion = staged.suspicion;
      db.trail = staged.trail;
      return result;
    },
  } as any;

  return { unitOfWork, db };
}

describe('ResolveSuspicionUseCase', () => {
  it('confirms an open Suspicion and writes the trail line in the same transaction', async () => {
    const { unitOfWork, db } = makeHarness(suspicionAt('OPEN'));

    const result = await new ResolveSuspicionUseCase(unitOfWork).execute({
      operatorId: 'operator-1',
      suspicionId: 'suspicion-1',
      verdict: 'confirmed',
      reason: 'pico sem historico',
      requestId: 'req-1',
    });

    expect(result.suspicion).toMatchObject({
      id: 'suspicion-1',
      status: 'CONFIRMED',
      reason: 'pico sem historico',
      resolvedBy: 'operator-1',
    });
    expect(result.suspicion.resolvedAt).toBeInstanceOf(Date);
    expect(db.suspicion?.status).toBe('CONFIRMED');

    expect(db.trail).toHaveLength(1);
    expect(db.trail[0].toObject()).toMatchObject({
      operatorId: 'operator-1',
      action: OPERATOR_AUDIT_ACTION.STORE_SUSPICION_CONFIRMED,
      targetType: 'store',
      targetId: 'store-1',
      after: { suspicionId: 'suspicion-1', type: 'VOLUME', verdict: 'CONFIRMED' },
      reason: 'pico sem historico',
      requestId: 'req-1',
    });
  });

  it('dismisses with its own action on the trail', async () => {
    const { unitOfWork, db } = makeHarness(suspicionAt('OPEN'));

    const result = await new ResolveSuspicionUseCase(unitOfWork).execute({
      operatorId: 'operator-1',
      suspicionId: 'suspicion-1',
      verdict: 'dismissed',
      reason: 'campanha de natal combinada',
    });

    expect(result.suspicion.status).toBe('DISMISSED');
    expect(db.suspicion?.status).toBe('DISMISSED');
    expect(db.trail.map((line) => line.toObject())).toMatchObject([
      {
        action: OPERATOR_AUDIT_ACTION.STORE_SUSPICION_DISMISSED,
        targetType: 'store',
        targetId: 'store-1',
        after: { suspicionId: 'suspicion-1', type: 'VOLUME', verdict: 'DISMISSED' },
        reason: 'campanha de natal combinada',
      },
    ]);
  });

  it.each(['', '   ', undefined])(
    'refuses a decision without a reason (%p) and writes nothing',
    async (reason) => {
      const { unitOfWork, db } = makeHarness(suspicionAt('OPEN'));

      await expect(
        new ResolveSuspicionUseCase(unitOfWork).execute({
          operatorId: 'operator-1',
          suspicionId: 'suspicion-1',
          verdict: 'confirmed',
          reason,
        }),
      ).rejects.toBeInstanceOf(OperatorDecisionReasonRequiredError);

      expect(db.suspicion?.status).toBe('OPEN');
      expect(db.trail).toHaveLength(0);
    },
  );

  it('refuses a second decision: the verdict is final', async () => {
    const { unitOfWork, db } = makeHarness(suspicionAt('OPEN'));
    const useCase = new ResolveSuspicionUseCase(unitOfWork);

    await useCase.execute({
      operatorId: 'operator-1',
      suspicionId: 'suspicion-1',
      verdict: 'confirmed',
      reason: 'procede',
    });

    await expect(
      useCase.execute({
        operatorId: 'operator-2',
        suspicionId: 'suspicion-1',
        verdict: 'dismissed',
        reason: 'nao procede',
      }),
    ).rejects.toBeInstanceOf(InvalidSuspicionTransitionError);

    expect(db.suspicion).toMatchObject({ status: 'CONFIRMED', resolvedBy: 'operator-1' });
    expect(db.trail).toHaveLength(1);
  });

  it('refuses the slower of two operators deciding at once, and rolls its line back', async () => {
    // Both read OPEN; the other operator's write lands first.
    const { unitOfWork, db } = makeHarness(suspicionAt('OPEN'));
    const racing = {
      execute: (work: any) =>
        unitOfWork.execute(async (repos: any) => {
          const read = await repos.suspicionRepository.findById('suspicion-1');
          const other = Suspicion.reconstitute({
            ...read.toObject(),
            reason: undefined,
            resolvedBy: undefined,
            resolvedAt: undefined,
          });
          other.resolve('DISMISSED', { reason: 'outro operador', resolvedBy: 'operator-2' });
          await repos.suspicionRepository.resolve(other);
          return work({
            ...repos,
            suspicionRepository: { ...repos.suspicionRepository, findById: async () => read },
          });
        }),
    } as any;

    await expect(
      new ResolveSuspicionUseCase(racing).execute({
        operatorId: 'operator-1',
        suspicionId: 'suspicion-1',
        verdict: 'confirmed',
        reason: 'procede',
      }),
    ).rejects.toBeInstanceOf(InvalidSuspicionTransitionError);

    expect(db.trail).toHaveLength(0);
  });

  it('still resolves the Suspicion of a store that lost LIVE', async () => {
    // A suspension for another reason does not answer whether the Suspicion
    // was right.
    const { unitOfWork, db } = makeHarness(
      suspicionAt('OPEN', 'suspended-store'),
      StoreLiveStatus.SUSPENDED,
    );

    await new ResolveSuspicionUseCase(unitOfWork).execute({
      operatorId: 'operator-1',
      suspicionId: 'suspicion-1',
      verdict: 'confirmed',
      reason: 'procedia; loja ja suspensa por documento',
    });

    expect(db.suspicion?.status).toBe('CONFIRMED');
    expect(db.trail[0].toObject()).toMatchObject({ targetId: 'suspended-store' });
  });

  it('answers a missing Suspicion with not found', async () => {
    const { unitOfWork, db } = makeHarness(null);

    await expect(
      new ResolveSuspicionUseCase(unitOfWork).execute({
        operatorId: 'operator-1',
        suspicionId: 'nope',
        verdict: 'confirmed',
        reason: 'procede',
      }),
    ).rejects.toBeInstanceOf(SuspicionNotFoundError);
    expect(db.trail).toHaveLength(0);
  });
});
