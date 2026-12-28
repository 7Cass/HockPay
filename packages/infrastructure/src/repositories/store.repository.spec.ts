import { describe, expect, it, vi } from 'vitest';
import { Store } from '@hockpay/core';
import { StoreRepository } from './store.repository';

describe('StoreRepository', () => {
  it('creates an account with an explicit id when saving a store', async () => {
    const prisma = {
      store: {
        create: vi.fn().mockResolvedValue(undefined),
      },
      account: {
        createMany: vi.fn().mockResolvedValue(undefined),
      },
    };
    const store = Store.create({
      merchantId: 'merchant-1',
      name: 'Media Kit',
      slug: 'media-kit',
    });

    const repository = new StoreRepository(prisma as any);

    await repository.save(store);

    // Uma conta por ambiente, criadas juntas: uma loja nunca existe com metade
    // do ledger.
    expect(prisma.account.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ storeId: store.id, environment: 'TEST', available: 0 }),
        expect.objectContaining({ storeId: store.id, environment: 'LIVE', available: 0 }),
      ],
    });
  });

  it('uses a transaction when the provided prisma client supports it', async () => {
    const tx = {
      store: {
        create: vi.fn().mockResolvedValue(undefined),
      },
      account: {
        createMany: vi.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<void>) => work(tx)),
    };
    const store = Store.create({
      merchantId: 'merchant-1',
      name: 'Media Kit',
      slug: 'media-kit',
    });

    const repository = new StoreRepository(prisma as any);

    await repository.save(store);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.store.create).toHaveBeenCalledTimes(1);
    expect(tx.account.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ storeId: store.id, environment: 'TEST' }),
        expect.objectContaining({ storeId: store.id, environment: 'LIVE' }),
      ],
    });
  });

  it('updates the profile without touching live status or commercial terms', async () => {
    const prisma = {
      store: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const updatedAt = new Date('2026-12-04T12:00:00Z');
    const repository = new StoreRepository(prisma as any);

    const updated = await repository.updateProfile('store-1', 'merchant-1', {
      name: 'Nova Loja',
      updatedAt,
    });

    expect(updated).toBe(true);
    expect(prisma.store.updateMany).toHaveBeenCalledWith({
      where: { id: 'store-1', merchantId: 'merchant-1' },
      data: { name: 'Nova Loja', city: null, updatedAt },
    });
  });

  it('reports false when the store does not belong to the merchant', async () => {
    const prisma = {
      store: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const repository = new StoreRepository(prisma as any);

    await expect(
      repository.updateProfile('store-1', 'other-merchant', {
        name: 'Nova Loja',
        updatedAt: new Date(),
      }),
    ).resolves.toBe(false);
  });

  describe('commercial terms, one row per method', () => {
    const TERMS = {
      PIX: { feePercent: 0.99, feeFixed: 5, releaseDays: 1 },
      CREDIT_CARD: { feePercent: 2.9, feeFixed: 39, releaseDays: 14 },
    };
    const row = {
      id: 'store-1',
      merchantId: 'merchant-1',
      name: 'Media Kit',
      slug: 'media-kit',
      isActive: true,
      liveStatus: 'APPROVED',
      liveStatusReason: null,
      liveStatusChangedAt: null,
      city: null,
      createdAt: new Date('2026-12-01T12:00:00Z'),
      updatedAt: new Date('2026-12-01T12:00:00Z'),
    };
    // Fora de ordem e com o Decimal do Prisma, que se le com Number().
    const termsRows = [
      {
        storeId: 'store-1',
        paymentMethod: 'CREDIT_CARD',
        feePercent: { valueOf: () => '2.9' },
        feeFixed: 39,
        releaseDays: 14,
      },
      {
        storeId: 'store-1',
        paymentMethod: 'PIX',
        feePercent: { valueOf: () => '0.99' },
        feeFixed: 5,
        releaseDays: 1,
      },
    ];

    it('saves a line for each method with the store', async () => {
      const prisma = {
        store: { create: vi.fn() },
        account: { createMany: vi.fn() },
      };
      const store = Store.create({ merchantId: 'merchant-1', name: 'Loja', slug: 'loja' });
      store.updateCommercialTerms(TERMS);

      await new StoreRepository(prisma as any).save(store);

      expect(prisma.store.create.mock.calls[0][0].data.commercialTerms).toEqual({
        create: [
          { paymentMethod: 'PIX', ...TERMS.PIX },
          { paymentMethod: 'CREDIT_CARD', ...TERMS.CREDIT_CARD },
        ],
      });
    });

    it('reads each line to its method, with and without the lock', async () => {
      const prisma = {
        store: {
          findUnique: vi.fn().mockResolvedValue({ ...row, commercialTerms: termsRows }),
        },
        $queryRaw: vi.fn().mockResolvedValue([row]),
        storeCommercialTerms: { findMany: vi.fn().mockResolvedValue(termsRows) },
      };
      const repository = new StoreRepository(prisma as any);

      expect((await repository.findById('store-1'))?.commercialTerms()).toEqual(TERMS);
      expect((await repository.findByIdForUpdate('store-1'))?.commercialTerms()).toEqual(TERMS);
    });

    it('fails loudly on a store without the line of a method', async () => {
      const prisma = {
        store: {
          findUnique: vi.fn().mockResolvedValue({ ...row, commercialTerms: [termsRows[1]] }),
        },
      };

      await expect(new StoreRepository(prisma as any).findById('store-1')).rejects.toThrow(
        /store-1 has no commercial terms for CREDIT_CARD/,
      );
    });
  });
});
