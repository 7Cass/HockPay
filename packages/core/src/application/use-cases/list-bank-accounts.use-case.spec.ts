import { describe, expect, it } from 'vitest';
import { BankAccount, PixKeyType } from '../../domain/entities/bank-account.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { IBankAccountRepository } from '../../domain/repositories/bank-account.repository.interface';
import { ListBankAccountsUseCase } from './list-bank-accounts.use-case';

function destination(id: string) {
  return BankAccount.create({
    storeId: 'store-1',
    pixKey: `${id}@loja.com`,
    pixKeyType: PixKeyType.EMAIL,
    holderName: 'Ana',
    holderDocument: '52998224725',
  });
}

/**
 * Uma conta com 1 saque LIVE em andamento e 2 TEST concluidos, outra sem saque.
 */
function repoWith(used: BankAccount, unused: BankAccount) {
  return {
    findByStoreId: async () => [used, unused],
    findUsageByStoreId: async () => ({
      [used.id]: {
        [Environment.TEST]: { total: 2, active: 0 },
        [Environment.LIVE]: { total: 1, active: 1 },
      },
    }),
  } as unknown as IBankAccountRepository;
}

describe('ListBankAccountsUseCase', () => {
  it('conta so os saques do ambiente da sessao, mas o bloqueio de exclusao vale para a loja', async () => {
    const used = destination('usada');
    const unused = destination('nova');
    const useCase = new ListBankAccountsUseCase(repoWith(used, unused));

    const [inTest, untouched] = await useCase.execute('store-1', Environment.TEST);

    expect(inTest).toMatchObject({
      hasWithdrawals: true,
      withdrawalCount: 2,
      activeWithdrawalCount: 0,
      hasActiveWithdrawals: false,
    });
    expect(untouched).toMatchObject({
      hasWithdrawals: false,
      withdrawalCount: 0,
      activeWithdrawalCount: 0,
      hasActiveWithdrawals: false,
    });

    const [inLive] = await useCase.execute('store-1', Environment.LIVE);
    expect(inLive).toMatchObject({
      hasWithdrawals: true,
      withdrawalCount: 1,
      activeWithdrawalCount: 1,
      hasActiveWithdrawals: true,
    });
  });

  it('sem ambiente (a mesa do operador) conta a loja inteira', async () => {
    const used = destination('usada');
    const useCase = new ListBankAccountsUseCase(repoWith(used, destination('nova')));

    const [all] = await useCase.execute('store-1');

    expect(all).toMatchObject({
      hasWithdrawals: true,
      withdrawalCount: 3,
      activeWithdrawalCount: 1,
      hasActiveWithdrawals: true,
    });
  });
});
