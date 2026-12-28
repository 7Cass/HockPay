import {
  Account,
  COMMERCIAL_TERMS_METHODS,
  CommercialTerms,
  Environment,
  InternalInvariantError,
  IStoreRepository,
  Store as DomainStore,
  StoreLiveStatus,
} from '@hockpay/core';
import {
  PrismaClient,
  Prisma,
  Store as PrismaStore,
  StoreCommercialTerms as PrismaStoreCommercialTerms,
} from '@hockpay/database';
import { toDomainStoreLiveStatus } from './prisma-mapping';

interface StoreRow {
  id: string;
  merchantId: string;
  name: string;
  slug: string;
  isActive: boolean;
  liveStatus: PrismaStore['liveStatus'];
  liveStatusReason: string | null;
  liveStatusChangedAt: Date | null;
  city: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type StoreWithTerms = StoreRow & { commercialTerms: PrismaStoreCommercialTerms[] };

const WITH_TERMS = { commercialTerms: true } as const;

/** A condicao como as linhas da tabela, uma por metodo. */
function toTermsRows(store: DomainStore) {
  const terms = store.commercialTerms();
  return COMMERCIAL_TERMS_METHODS.map((paymentMethod) => ({
    paymentMethod,
    ...terms[paymentMethod],
  }));
}

/**
 * As linhas da tabela como a condicao inteira. Uma loja sem a linha de um
 * metodo e dado corrompido: falha aqui, dizendo qual, em vez de cobrar pelo
 * padrao uma taxa que ninguem decidiu.
 */
function toDomainTerms(storeId: string, rows: PrismaStoreCommercialTerms[]): CommercialTerms {
  return Object.fromEntries(
    COMMERCIAL_TERMS_METHODS.map((method) => {
      const row = rows.find((candidate) => candidate.paymentMethod === method);
      if (!row) {
        throw new InternalInvariantError(`Store ${storeId} has no commercial terms for ${method}`);
      }
      return [
        method,
        {
          feePercent: Number(row.feePercent),
          feeFixed: row.feeFixed,
          releaseDays: row.releaseDays,
        },
      ];
    }),
  ) as CommercialTerms;
}

export class StoreRepository implements IStoreRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(store: DomainStore): Promise<void> {
    const write = async (client: PrismaClient | Prisma.TransactionClient): Promise<void> => {
      // Uma conta por ambiente, criadas juntas. Criar a conta LIVE sob demanda
      // seria uma condicional a mais em todo caminho de escrita, e um 500
      // esperando o primeiro caminho que esquecesse dela.
      const accounts = [Environment.TEST, Environment.LIVE].map((environment) =>
        Account.create({ storeId: store.id, environment }),
      );

      await client.store.create({
        data: {
          id: store.id,
          merchantId: store.merchantId,
          name: store.name,
          slug: store.slug,
          isActive: store.isActive,
          liveStatus: store.liveStatus,
          liveStatusReason: store.liveStatusReason,
          liveStatusChangedAt: store.liveStatusChangedAt,
          city: store.city,
          createdAt: store.createdAt,
          updatedAt: store.updatedAt,
          commercialTerms: { create: toTermsRows(store) },
        },
      });

      await client.account.createMany({
        data: accounts.map((account) => ({
          id: account.id,
          storeId: account.storeId,
          environment: account.environment,
          available: account.available,
          pending: account.pending,
          blocked: account.blocked,
          currency: account.currency,
          updatedAt: account.updatedAt,
        })),
      });
    };

    if (this.supportsTransaction(this.prisma)) {
      await this.prisma.$transaction(write);
      return;
    }

    await write(this.prisma);
  }

  async findById(id: string): Promise<DomainStore | null> {
    const data = await this.prisma.store.findUnique({
      where: { id },
      include: WITH_TERMS,
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findByIdForUpdate(id: string): Promise<DomainStore | null> {
    const rows = await this.prisma.$queryRaw<StoreRow[]>`
      SELECT
        id,
        merchant_id AS "merchantId",
        name,
        slug,
        is_active AS "isActive",
        live_status AS "liveStatus",
        live_status_reason AS "liveStatusReason",
        live_status_changed_at AS "liveStatusChangedAt",
        city,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM stores
      WHERE id = ${id}
      FOR UPDATE
    `;

    const row = rows[0];
    if (!row) return null;

    // Lidas depois da trava da loja: quem muda a condicao trava a loja antes.
    const commercialTerms = await this.prisma.storeCommercialTerms.findMany({
      where: { storeId: id },
    });
    return this.toDomain({ ...row, commercialTerms });
  }

  async findByIdAndMerchantId(id: string, merchantId: string): Promise<DomainStore | null> {
    const data = await this.prisma.store.findFirst({
      where: { id, merchantId },
      include: WITH_TERMS,
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findBySlug(slug: string): Promise<DomainStore | null> {
    const data = await this.prisma.store.findUnique({
      where: { slug },
      include: WITH_TERMS,
    });

    if (!data) return null;
    return this.toDomain(data);
  }

  async findByMerchantId(merchantId: string): Promise<DomainStore[]> {
    const data = await this.prisma.store.findMany({
      where: { merchantId },
      include: WITH_TERMS,
    });

    return data.map((item) => this.toDomain(item));
  }

  async update(store: DomainStore): Promise<void> {
    await this.prisma.store.update({
      where: { id: store.id },
      data: {
        name: store.name,
        isActive: store.isActive,
        liveStatus: store.liveStatus,
        liveStatusReason: store.liveStatusReason ?? null,
        liveStatusChangedAt: store.liveStatusChangedAt ?? null,
        city: store.city,
        updatedAt: store.updatedAt,
        commercialTerms: {
          upsert: toTermsRows(store).map((row) => ({
            where: {
              storeId_paymentMethod: { storeId: store.id, paymentMethod: row.paymentMethod },
            },
            create: row,
            update: row,
          })),
        },
      },
    });
  }

  async updateProfile(
    id: string,
    merchantId: string,
    profile: { name: string; city?: string; updatedAt: Date },
  ): Promise<boolean> {
    const result = await this.prisma.store.updateMany({
      where: { id, merchantId },
      data: {
        name: profile.name,
        city: profile.city ?? null,
        updatedAt: profile.updatedAt,
      },
    });
    return result.count > 0;
  }

  async delete(id: string): Promise<void> {
    await this.prisma.store.delete({
      where: { id },
    });
  }

  async findByIds(ids: string[]): Promise<DomainStore[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.store.findMany({
      where: { id: { in: ids } },
      include: WITH_TERMS,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async listActive(): Promise<DomainStore[]> {
    const rows = await this.prisma.store.findMany({
      where: {
        isActive: true,
      },
      include: WITH_TERMS,
    });
    return rows.map((row) => this.toDomain(row));
  }

  async listByLiveStatus(params: {
    liveStatus?: StoreLiveStatus;
    limit: number;
    offset: number;
  }): Promise<DomainStore[]> {
    const rows = await this.prisma.store.findMany({
      where: this.liveStatusWhere(params.liveStatus),
      include: WITH_TERMS,
      // O id desempata: com dois registros no mesmo milissegundo, so
      // createdAt deixa o banco escolher a ordem a cada query, e a paginacao
      // por offset repete ou pula um item entre paginas.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: params.limit,
      skip: params.offset,
    });

    return rows.map((row) => this.toDomain(row));
  }

  async countByLiveStatus(params: { liveStatus?: StoreLiveStatus }): Promise<number> {
    return this.prisma.store.count({ where: this.liveStatusWhere(params.liveStatus) });
  }

  /** O mesmo filtro na pagina e na contagem: um total de outro filtro mente. */
  private liveStatusWhere(liveStatus?: StoreLiveStatus) {
    return liveStatus ? { liveStatus } : undefined;
  }

  private toDomain(data: StoreWithTerms): DomainStore {
    return DomainStore.reconstitute({
      id: data.id,
      merchantId: data.merchantId,
      name: data.name,
      slug: data.slug,
      isActive: data.isActive,
      liveStatus: toDomainStoreLiveStatus(data.liveStatus),
      liveStatusReason: data.liveStatusReason ?? undefined,
      liveStatusChangedAt: data.liveStatusChangedAt ?? undefined,
      commercialTerms: toDomainTerms(data.id, data.commercialTerms),
      city: data.city ?? undefined,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }

  private supportsTransaction(
    prisma: PrismaClient | Prisma.TransactionClient,
  ): prisma is PrismaClient {
    return '$transaction' in prisma && typeof prisma.$transaction === 'function';
  }
}
