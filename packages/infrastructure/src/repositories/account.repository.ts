import { IAccountRepository, Account as DomainAccount, Environment } from '@hockpay/core';
import { PrismaClient, Account as PrismaAccount, Prisma } from '@hockpay/database';
import { toDomainEnvironment } from './prisma-mapping';

type AccountRow = {
  id: string;
  storeId: string;
  environment: Environment;
  available: number;
  pending: number;
  blocked: number;
  currency: string;
  updatedAt: Date;
};

/**
 * Shared implementation of IAccountRepository using Prisma.
 */
export class AccountRepository implements IAccountRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(account: DomainAccount): Promise<void> {
    await this.prisma.account.create({
      data: {
        id: account.id,
        storeId: account.storeId,
        environment: account.environment,
        available: account.available,
        pending: account.pending,
        blocked: account.blocked,
        currency: account.currency,
        updatedAt: account.updatedAt,
      },
    });
  }

  async update(account: DomainAccount): Promise<void> {
    await this.prisma.account.update({
      where: { id: account.id },
      data: {
        available: account.available,
        pending: account.pending,
        blocked: account.blocked,
        currency: account.currency,
        updatedAt: account.updatedAt,
      },
    });
  }

  async findById(id: string): Promise<DomainAccount | null> {
    const prismaAccount = await this.prisma.account.findUnique({
      where: { id },
    });

    if (!prismaAccount) {
      return null;
    }

    return this.toDomain(prismaAccount);
  }

  async findByIdForUpdate(id: string): Promise<DomainAccount | null> {
    const rows = await this.prisma.$queryRaw<AccountRow[]>`
      SELECT
        id,
        store_id AS "storeId",
        environment,
        available,
        pending,
        blocked,
        currency,
        updated_at AS "updatedAt"
      FROM accounts
      WHERE id = ${id}
      FOR UPDATE
    `;

    const row = rows[0];
    return row ? this.toDomain(row) : null;
  }

  async findByStoreIdAndEnvironment(
    storeId: string,
    environment: Environment,
  ): Promise<DomainAccount | null> {
    const prismaAccount = await this.prisma.account.findUnique({
      where: { storeId_environment: { storeId, environment } },
    });

    if (!prismaAccount) {
      return null;
    }

    return this.toDomain(prismaAccount);
  }

  async findByStoreIdAndEnvironmentForUpdate(
    storeId: string,
    environment: Environment,
  ): Promise<DomainAccount | null> {
    const rows = await this.prisma.$queryRaw<AccountRow[]>`
      SELECT
        id,
        store_id AS "storeId",
        environment,
        available,
        pending,
        blocked,
        currency,
        updated_at AS "updatedAt"
      FROM accounts
      WHERE store_id = ${storeId}
        AND environment = ${environment}::"Environment"
      FOR UPDATE
    `;

    const row = rows[0];
    return row ? this.toDomain(row) : null;
  }

  private toDomain(prismaAccount: PrismaAccount): DomainAccount {
    return DomainAccount.reconstitute({
      id: prismaAccount.id,
      storeId: prismaAccount.storeId,
      environment: toDomainEnvironment(prismaAccount.environment),
      available: prismaAccount.available,
      pending: prismaAccount.pending,
      blocked: prismaAccount.blocked,
      currency: prismaAccount.currency,
      updatedAt: prismaAccount.updatedAt,
    });
  }
}
