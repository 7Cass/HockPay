import { describe, expect, it, vi } from 'vitest';
import { Store } from '../../domain/entities/store.entity';
import { StoreNotFoundError } from '../../domain/errors/store-not-found.error';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { UpdateStoreProfileUseCase } from './update-store-profile.use-case';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

function buildStore(): Store {
  return Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Old',
    slug: 'old',
    isActive: true,
    liveStatus: StoreLiveStatus.NOT_REQUESTED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

describe('UpdateStoreProfileUseCase', () => {
  it('updates name and city and ignores a missing fee field', async () => {
    const store = buildStore();
    const repository = {
      findByIdAndMerchantId: vi.fn().mockResolvedValue(store),
      update: vi.fn(),
      updateProfile: vi.fn().mockResolvedValue(true),
    };

    const result = await new UpdateStoreProfileUseCase(repository as never).execute({
      storeId: 'store-1',
      merchantId: 'merchant-1',
      name: 'Nova Loja',
      city: 'Curitiba',
    });

    expect(result.store.name).toBe('Nova Loja');
    expect(result.store.city).toBe('Curitiba');
    expect(result.store.commercialTerms.PIX.feePercent).toBe(1.5);
  });

  it('writes only the profile columns, never live status or commercial terms', async () => {
    const store = buildStore();
    const repository = {
      findByIdAndMerchantId: vi.fn().mockResolvedValue(store),
      update: vi.fn(),
      updateProfile: vi.fn().mockResolvedValue(true),
    };

    await new UpdateStoreProfileUseCase(repository as never).execute({
      storeId: 'store-1',
      merchantId: 'merchant-1',
      name: 'Nova Loja',
      city: 'Curitiba',
    });

    // A leitura nao trava a linha: regravar a loja inteira desfaria uma
    // suspensao ou uma taxa nova gravada pela mesa nesse intervalo.
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.updateProfile).toHaveBeenCalledWith('store-1', 'merchant-1', {
      name: 'Nova Loja',
      city: 'Curitiba',
      updatedAt: store.updatedAt,
    });
  });

  it('fails with StoreNotFoundError when the row disappears before the write', async () => {
    const repository = {
      findByIdAndMerchantId: vi.fn().mockResolvedValue(buildStore()),
      update: vi.fn(),
      updateProfile: vi.fn().mockResolvedValue(false),
    };

    await expect(
      new UpdateStoreProfileUseCase(repository as never).execute({
        storeId: 'store-1',
        merchantId: 'merchant-1',
        name: 'Nova Loja',
      }),
    ).rejects.toBeInstanceOf(StoreNotFoundError);
  });
});
