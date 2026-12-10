import {
  ISuspicionRepository,
  SUSPICION_STATUS,
  Suspicion as DomainSuspicion,
  SuspicionAlreadyOpenError,
  StoreSuspicionPage,
  SuspicionPage,
  SuspicionType,
} from '@hockpay/core';
import { Prisma, PrismaClient, Suspicion as PrismaSuspicion } from '@hockpay/database';
import {
  toDomainSuspicionReference,
  toDomainSuspicionStatus,
  toDomainSuspicionType,
} from './prisma-mapping';

/**
 * Suspicions of the risk engine.
 *
 * Amounts are `BigInt` columns, because the sum of many payments outgrows the
 * int4 of one, and come back as `number` cents (docs/adr/0010). At most one
 * OPEN per store and type is enforced by the partial unique index
 * `suspicions_one_open_per_store_type_idx`, not here; `create` turns its
 * violation into `SuspicionAlreadyOpenError`, so core never sees Prisma.
 */
export class SuspicionRepository implements ISuspicionRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async create(suspicion: DomainSuspicion): Promise<void> {
    const { evidence } = suspicion;
    try {
      await this.prisma.suspicion.create({
        data: {
          id: suspicion.id,
          storeId: suspicion.storeId,
          type: suspicion.type,
          status: suspicion.status,
          measure: BigInt(evidence.measure),
          storeAverage: BigInt(evidence.storeAverage),
          floor: BigInt(evidence.floor),
          threshold: BigInt(evidence.threshold),
          reference: evidence.reference,
          windowStart: evidence.windowStart,
          windowEnd: evidence.windowEnd,
          paymentIds: [...evidence.paymentIds],
          sampleSize: evidence.sampleSize,
          createdAt: suspicion.createdAt,
        },
      });
    } catch (error) {
      if (isOneOpenViolation(error)) {
        throw new SuspicionAlreadyOpenError(suspicion.storeId, suspicion.type);
      }
      throw error;
    }
  }

  async findById(id: string): Promise<DomainSuspicion | null> {
    const row = await this.prisma.suspicion.findUnique({ where: { id } });
    return row ? this.toDomain(row) : null;
  }

  async resolve(suspicion: DomainSuspicion): Promise<boolean> {
    // Condicional a OPEN: entre a leitura e esta escrita outro operador pode
    // ter decidido. count 0 e a segunda decisao, e o use case a recusa.
    const { count } = await this.prisma.suspicion.updateMany({
      where: { id: suspicion.id, status: SUSPICION_STATUS.OPEN },
      data: {
        status: suspicion.status,
        reason: suspicion.reason,
        resolvedById: suspicion.resolvedBy,
        resolvedAt: suspicion.resolvedAt,
      },
    });
    return count === 1;
  }

  async findOpen(storeId: string, type: SuspicionType): Promise<DomainSuspicion | null> {
    const row = await this.prisma.suspicion.findFirst({
      where: { storeId, type, status: SUSPICION_STATUS.OPEN },
    });
    return row ? this.toDomain(row) : null;
  }

  async findLatest(storeId: string, type: SuspicionType): Promise<DomainSuspicion | null> {
    const row = await this.prisma.suspicion.findFirst({
      where: { storeId, type },
      orderBy: [{ windowEnd: 'desc' }, { id: 'desc' }],
    });
    return row ? this.toDomain(row) : null;
  }

  async listOpen(page: SuspicionPage): Promise<DomainSuspicion[]> {
    const rows = await this.prisma.suspicion.findMany({
      where: { status: SUSPICION_STATUS.OPEN },
      // O id desempata, como na trilha: sem ele a paginacao por offset repete
      // ou pula um item quando duas nascem no mesmo milissegundo.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: page.limit,
      skip: page.offset,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async countOpen(): Promise<number> {
    return this.prisma.suspicion.count({ where: { status: SUSPICION_STATUS.OPEN } });
  }

  async listByStore(page: StoreSuspicionPage): Promise<DomainSuspicion[]> {
    const rows = await this.prisma.suspicion.findMany({
      where: { storeId: page.storeId },
      // Mais recente primeiro, no indice (store_id, created_at desc); o id
      // desempata pelo mesmo motivo da lista de abertas.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
      skip: page.offset,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async countByStore(storeId: string): Promise<number> {
    return this.prisma.suspicion.count({ where: { storeId } });
  }

  private toDomain(row: PrismaSuspicion): DomainSuspicion {
    return DomainSuspicion.reconstitute({
      id: row.id,
      storeId: row.storeId,
      type: toDomainSuspicionType(row.type),
      status: toDomainSuspicionStatus(row.status),
      evidence: {
        measure: Number(row.measure),
        storeAverage: Number(row.storeAverage),
        floor: Number(row.floor),
        threshold: Number(row.threshold),
        reference: toDomainSuspicionReference(row.reference),
        windowStart: row.windowStart,
        windowEnd: row.windowEnd,
        paymentIds: row.paymentIds,
        sampleSize: row.sampleSize,
      },
      reason: row.reason ?? undefined,
      resolvedBy: row.resolvedById ?? undefined,
      resolvedAt: row.resolvedAt ?? undefined,
      createdAt: row.createdAt,
    });
  }
}

/**
 * A unique violation on `suspicions` is the partial one-open index: the only
 * other unique index is the primary key, a fresh uuid from the domain.
 * Postgres reports it by columns (`store_id, type`) or by the index name,
 * depending on what the engine parsed, so the test rules out the key instead
 * of matching one spelling.
 */
function isOneOpenViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  const names = (Array.isArray(target) ? target : [target]).map(String);
  return !names.some((name) => name === 'id' || name === 'suspicions_pkey');
}
