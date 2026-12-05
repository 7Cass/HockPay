import { describe, expect, it, vi } from 'vitest';
import { Account } from '../../domain/entities/account.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { WithdrawalLimitExceededError } from '../../domain/errors/withdrawal-limit-exceeded.error';
import { IAccountRepository } from '../../domain/repositories/account.repository.interface';
import { IWithdrawalRepository } from '../../domain/repositories/withdrawal.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { WithdrawalPolicy } from '../services/withdrawal-policy.service';
import { GetWithdrawalPolicyUseCase } from './get-withdrawal-policy.use-case';

describe('GetWithdrawalPolicyUseCase', () => {
  it('devolve a regra que o saque usa para recusar', async () => {
    const { useCase } = makeFixture();

    const result = await useCase.execute({ storeId: 'store-1', environment: Environment.TEST });

    expect(result.policy).toEqual(WithdrawalPolicy.defaults);
  });

  it('conta o dia da conta do ambiente pedido, e nao o da outra', async () => {
    const { useCase } = makeFixture({
      usage: {
        'account-test': { amount: 30_000, count: 3 },
        'account-live': { amount: 700_000, count: 9 },
      },
    });

    const test = await useCase.execute({ storeId: 'store-1', environment: Environment.TEST });
    const live = await useCase.execute({ storeId: 'store-1', environment: Environment.LIVE });

    expect(test.today).toEqual({
      requestedAmountInCents: 30_000,
      requestedCount: 3,
      remainingAmountInCents: 970_000,
      remainingCount: 7,
    });
    expect(live.today).toEqual({
      requestedAmountInCents: 700_000,
      requestedCount: 9,
      remainingAmountInCents: 300_000,
      remainingCount: 1,
    });
  });

  it('o que sobra no dia e exatamente o que o saque ainda aceita', async () => {
    // A tela confia neste numero para avisar antes. Se ele e a recusa do
    // `validate` discordassem por um centavo, a tela diria "cabe" e a API
    // recusaria -- ou o contrario.
    const policy = new WithdrawalPolicy();
    const usage = { amount: 996_000, count: 4 };
    const { useCase } = makeFixture({ usage: { 'account-test': usage }, policy });

    const { today } = await useCase.execute({ storeId: 'store-1', environment: Environment.TEST });
    const validate = (amountInCents: number) =>
      policy.validate({
        amountInCents,
        dailyAmountAlreadyRequested: usage.amount,
        dailyCountAlreadyRequested: usage.count,
      });

    expect(today.remainingAmountInCents).toBe(4_000);
    expect(() => validate(today.remainingAmountInCents)).not.toThrow();
    expect(() => validate(today.remainingAmountInCents + 1)).toThrow(WithdrawalLimitExceededError);
  });

  it('nunca diz que sobra menos que zero', async () => {
    const { useCase } = makeFixture({
      usage: { 'account-test': { amount: 1_200_000, count: 12 } },
    });

    const { today } = await useCase.execute({ storeId: 'store-1', environment: Environment.TEST });

    expect(today.remainingAmountInCents).toBe(0);
    expect(today.remainingCount).toBe(0);
  });

  it('conta o dia do relogio do servidor, de meia-noite ao fim do dia', async () => {
    const { useCase, withdrawalRepository } = makeFixture();

    await useCase.execute({ storeId: 'store-1', environment: Environment.TEST });

    const [accountId, start, end] = withdrawalRepository.countCreatedInRange.mock.calls[0];
    expect(accountId).toBe('account-test');
    expect([start.getHours(), start.getMinutes(), start.getSeconds()]).toEqual([0, 0, 0]);
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000 - 1);
  });

  it('recusa loja sem conta no ambiente', async () => {
    const { useCase } = makeFixture();

    await expect(
      useCase.execute({ storeId: 'other-store', environment: Environment.TEST }),
    ).rejects.toBeInstanceOf(AccountNotFoundError);
  });
});

function makeFixture(
  options: {
    usage?: Record<string, { amount: number; count: number }>;
    policy?: WithdrawalPolicy;
  } = {},
) {
  const accounts = {
    [Environment.TEST]: makeAccount('account-test', Environment.TEST),
    [Environment.LIVE]: makeAccount('account-live', Environment.LIVE),
  };
  const usageOf = (accountId: string) => options.usage?.[accountId] ?? { amount: 0, count: 0 };

  const accountRepository = {
    findByStoreIdAndEnvironment: vi.fn(async (storeId: string, environment: Environment) =>
      storeId === 'store-1' ? accounts[environment] : null,
    ),
  };
  const withdrawalRepository = {
    sumAmountCreatedInRange: vi.fn(
      async (accountId: string, _start: Date, _end: Date) => usageOf(accountId).amount,
    ),
    countCreatedInRange: vi.fn(
      async (accountId: string, _start: Date, _end: Date) => usageOf(accountId).count,
    ),
  };

  const useCase = new GetWithdrawalPolicyUseCase(
    accountRepository as unknown as IAccountRepository,
    withdrawalRepository as unknown as IWithdrawalRepository,
    options.policy,
  );

  return { useCase, withdrawalRepository };
}

function makeAccount(id: string, environment: Environment): Account {
  return Account.reconstitute({
    id,
    storeId: 'store-1',
    environment,
    available: 100_000,
    pending: 0,
    blocked: 0,
    currency: 'BRL',
    updatedAt: new Date(),
  });
}
