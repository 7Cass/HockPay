import { describe, expect, it, vi } from 'vitest';
import { ListTransactionsUseCase } from './list-transactions.use-case';
import { Environment } from '../../domain/value-objects/environment.vo';

describe('ListTransactionsUseCase', () => {
  it('caps the page size at 100 whatever the caller asks', async () => {
    const transactionRepository = {
      findWithFilters: vi.fn().mockResolvedValue([]),
      countWithFilters: vi.fn().mockResolvedValue(0),
    };
    const accountRepository = {
      findByStoreIdAndEnvironment: vi.fn().mockResolvedValue({ id: 'account-1' }),
    };
    const useCase = new ListTransactionsUseCase(
      transactionRepository as never,
      accountRepository as never,
    );

    const result = await useCase.execute({
      storeId: 'store-1',
      environment: Environment.TEST,
      limit: 100_000_000,
    });

    expect(transactionRepository.findWithFilters).toHaveBeenCalledWith(expect.anything(), 1, 100);
    expect(result.meta.limit).toBe(100);
  });
});
