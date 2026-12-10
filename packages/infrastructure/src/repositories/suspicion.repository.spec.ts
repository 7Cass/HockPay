import { describe, expect, it, vi } from 'vitest';
import {
  SUSPICION_REFERENCE,
  SUSPICION_TYPE,
  Suspicion,
  SuspicionAlreadyOpenError,
} from '@hockpay/core';
import { Prisma } from '@hockpay/database';
import { SuspicionRepository } from './suspicion.repository';

function raised(): Suspicion {
  const windowEnd = new Date('2026-12-06T15:00:00.000Z');
  return Suspicion.raise({
    storeId: 'store-1',
    type: SUSPICION_TYPE.VOLUME,
    raisedAt: windowEnd,
    evidence: {
      measure: 500_000,
      storeAverage: 0,
      floor: 500_000,
      threshold: 500_000,
      reference: SUSPICION_REFERENCE.FLOOR,
      windowStart: new Date(windowEnd.getTime() - 60 * 60 * 1000),
      windowEnd,
      paymentIds: ['pay-1'],
      sampleSize: null,
    },
  });
}

function uniqueViolation(target: unknown): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { modelName: 'Suspicion', target },
  });
}

function repositoryWhoseCreateThrows(error: unknown): SuspicionRepository {
  const prisma = { suspicion: { create: vi.fn().mockRejectedValue(error) } };
  return new SuspicionRepository(prisma as never);
}

describe('SuspicionRepository.create', () => {
  // Postgres reports the partial index by its columns or by its name,
  // depending on what the engine could parse: both mean "one is open".
  it.each([[['store_id', 'type']], ['suspicions_one_open_per_store_type_idx']])(
    'turns the one-open-per-store-and-type violation (target %j) into SuspicionAlreadyOpenError',
    async (target) => {
      const repository = repositoryWhoseCreateThrows(uniqueViolation(target));

      await expect(repository.create(raised())).rejects.toBeInstanceOf(SuspicionAlreadyOpenError);
    },
  );

  it('lets any other database error through untouched', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('Foreign key failed', {
      code: 'P2003',
      clientVersion: 'test',
    });
    const repository = repositoryWhoseCreateThrows(error);

    await expect(repository.create(raised())).rejects.toBe(error);
  });
});
