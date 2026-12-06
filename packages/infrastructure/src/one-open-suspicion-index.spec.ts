import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The partial unique index is the database's defence under the cron's lock:
 * two sweeps at once must not raise two OPEN Suspicions for the same store and
 * type. Prisma cannot declare it, so it lives only in the migration's SQL, and
 * a `db push` or a regenerated migration would drop it without a word.
 */
describe('suspicions_one_open_per_store_type_idx', () => {
  const databaseRoot = resolve(__dirname, '../../database');
  const schema = readFileSync(resolve(databaseRoot, 'prisma/schema.prisma'), 'utf8');
  const migration = readFileSync(
    resolve(databaseRoot, 'prisma/migrations/20261206120000_suspicions/migration.sql'),
    'utf8',
  );

  it('keeps the partial unique index named in both schema and migration', () => {
    expect(schema).toContain('suspicions_one_open_per_store_type_idx');
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX "suspicions_one_open_per_store_type_idx"\s+ON "suspicions" \("store_id", "type"\)\s+WHERE "status" = 'OPEN';/,
    );
  });
});
