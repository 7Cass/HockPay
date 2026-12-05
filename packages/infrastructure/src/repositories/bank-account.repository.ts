import {
  IBankAccountRepository,
  BankAccountUsage,
  BankAccount as DomainBankAccount,
} from '@hockpay/core';
import { PrismaClient, Prisma, BankAccount as PrismaBankAccount } from '@hockpay/database';
import { toDomainEnvironment, toDomainPixKeyType } from './prisma-mapping';

export class BankAccountRepository implements IBankAccountRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(bankAccount: DomainBankAccount): Promise<void> {
    await this.prisma.bankAccount.upsert({
      where: { id: bankAccount.id },
      update: {
        storeId: bankAccount.storeId,
        pixKey: bankAccount.pixKey,
        pixKeyType: bankAccount.pixKeyType,
        holderName: bankAccount.holderName,
        holderDocument: bankAccount.holderDocument,
        isDefault: bankAccount.isDefault,
        isVerified: bankAccount.isVerified,
        updatedAt: bankAccount.updatedAt,
      },
      create: {
        id: bankAccount.id,
        storeId: bankAccount.storeId,
        pixKey: bankAccount.pixKey,
        pixKeyType: bankAccount.pixKeyType,
        holderName: bankAccount.holderName,
        holderDocument: bankAccount.holderDocument,
        isDefault: bankAccount.isDefault,
        isVerified: bankAccount.isVerified,
        createdAt: bankAccount.createdAt,
        updatedAt: bankAccount.updatedAt,
      },
    });
  }

  async findById(id: string): Promise<DomainBankAccount | null> {
    const prismaBankAccount = await this.prisma.bankAccount.findUnique({
      where: { id },
    });

    if (!prismaBankAccount) {
      return null;
    }

    return this.toDomain(prismaBankAccount);
  }

  async findByStoreId(storeId: string): Promise<DomainBankAccount[]> {
    const accounts = await this.prisma.bankAccount.findMany({
      where: { storeId },
      orderBy: { createdAt: 'desc' },
    });

    return accounts.map(this.toDomain);
  }

  async findUsageByStoreId(storeId: string): Promise<Record<string, BankAccountUsage>> {
    const [all, active] = await Promise.all([
      this.prisma.withdrawal.groupBy({
        by: ['bankAccountId', 'environment'],
        where: { bankAccount: { storeId } },
        _count: { _all: true },
      }),
      this.prisma.withdrawal.groupBy({
        by: ['bankAccountId', 'environment'],
        where: { bankAccount: { storeId }, status: { in: ['PENDING', 'PROCESSING'] } },
        _count: { _all: true },
      }),
    ]);

    const activeByKey = new Map(
      active.map((group) => [`${group.bankAccountId}:${group.environment}`, group._count._all]),
    );
    const usage: Record<string, BankAccountUsage> = {};
    for (const group of all) {
      const environment = toDomainEnvironment(group.environment);
      usage[group.bankAccountId] = {
        ...usage[group.bankAccountId],
        [environment]: {
          total: group._count._all,
          active: activeByKey.get(`${group.bankAccountId}:${group.environment}`) ?? 0,
        },
      };
    }

    return usage;
  }

  async clearDefaultFlagExcept(storeId: string, keepDefaultId: string): Promise<void> {
    await this.prisma.bankAccount.updateMany({
      where: {
        storeId,
        id: { not: keepDefaultId },
        isDefault: true,
      },
      data: {
        isDefault: false,
      },
    });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.bankAccount.delete({
      where: { id },
    });
  }

  private toDomain(prismaBankAccount: PrismaBankAccount): DomainBankAccount {
    return DomainBankAccount.reconstitute({
      id: prismaBankAccount.id,
      storeId: prismaBankAccount.storeId,
      pixKey: prismaBankAccount.pixKey,
      pixKeyType: toDomainPixKeyType(prismaBankAccount.pixKeyType),
      holderName: prismaBankAccount.holderName,
      holderDocument: prismaBankAccount.holderDocument,
      isDefault: prismaBankAccount.isDefault,
      isVerified: prismaBankAccount.isVerified,
      createdAt: prismaBankAccount.createdAt,
      updatedAt: prismaBankAccount.updatedAt,
    });
  }
}
