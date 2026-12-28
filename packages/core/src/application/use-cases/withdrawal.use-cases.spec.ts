import { describe, expect, it, vi } from 'vitest';
import { Account } from '../../domain/entities/account.entity';
import { BankAccount, PixKeyType } from '../../domain/entities/bank-account.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Store } from '../../domain/entities/store.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { Withdrawal, WithdrawalStatus } from '../../domain/entities/withdrawal.entity';
import { BankAccountNotFoundError } from '../../domain/errors/bank-account-not-found.error';
import { BankAccountNotVerifiedError } from '../../domain/errors/bank-account-not-verified.error';
import { InsufficientWithdrawalBalanceError } from '../../domain/errors/insufficient-withdrawal-balance.error';
import { InvalidWithdrawalAmountError } from '../../domain/errors/invalid-withdrawal-amount.error';
import { WithdrawalLimitExceededError } from '../../domain/errors/withdrawal-limit-exceeded.error';
import { LiveEnvironmentNotAllowedError } from '../../domain/errors/live-environment-not-allowed.error';
import { StoreLiveNotEnabledError } from '../../domain/errors/store-live-not-enabled.error';
import { Environment } from '../../domain/value-objects/environment.vo';
import {
  IUnitOfWork,
  ITransactedRepositories,
} from '../../domain/repositories/unit-of-work.interface';
import { CompleteWithdrawalUseCase } from './complete-withdrawal.use-case';
import { CreateWithdrawalUseCase } from './create-withdrawal.use-case';
import { FailWithdrawalUseCase } from './fail-withdrawal.use-case';
import { GetWithdrawalUseCase } from './get-withdrawal.use-case';
import { ListWithdrawalsUseCase } from './list-withdrawals.use-case';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

describe('withdrawal use cases', () => {
  it('creates a valid withdrawal and reserves available balance', async () => {
    const fixture = makeFixture({ available: 20_000 });
    const useCase = new CreateWithdrawalUseCase(fixture.unitOfWork);

    const result = await useCase.execute({
      storeId: fixture.store.id,
      bankAccountId: fixture.bankAccount.id,
      amount: 10_000,
      requestId: 'req-1',
    });

    expect(result.withdrawal.status).toBe(WithdrawalStatus.PENDING);
    expect(result.withdrawal.fee).toBe(199);
    expect(result.withdrawal.netAmount).toBe(9_801);
    expect(result.account.available).toBe(10_000);
    expect(result.account.blocked).toBe(10_000);
    expect(fixture.transactions).toHaveLength(1);
    expect(fixture.transactions[0].type).toBe(TransactionType.WITHDRAWAL_RESERVED);
    expect(fixture.accountRepository.findByStoreIdAndEnvironmentForUpdate).toHaveBeenCalledWith(
      fixture.store.id,
      Environment.TEST,
    );
    expect(fixture.outbox.map((event) => event.eventType)).toEqual(['withdrawal.created']);
  });

  it('rejects insufficient balance', async () => {
    const fixture = makeFixture({ available: 5_000 });
    const useCase = new CreateWithdrawalUseCase(fixture.unitOfWork);

    await expect(
      useCase.execute({
        storeId: fixture.store.id,
        bankAccountId: fixture.bankAccount.id,
        amount: 10_000,
      }),
    ).rejects.toBeInstanceOf(InsufficientWithdrawalBalanceError);
  });

  it('rejects unverified or foreign bank accounts', async () => {
    const unverified = makeFixture({ bankAccountVerified: false });
    await expect(
      new CreateWithdrawalUseCase(unverified.unitOfWork).execute({
        storeId: unverified.store.id,
        bankAccountId: unverified.bankAccount.id,
        amount: 10_000,
      }),
    ).rejects.toBeInstanceOf(BankAccountNotVerifiedError);

    const foreign = makeFixture({ bankAccountStoreId: 'other-store' });
    await expect(
      new CreateWithdrawalUseCase(foreign.unitOfWork).execute({
        storeId: foreign.store.id,
        bankAccountId: foreign.bankAccount.id,
        amount: 10_000,
      }),
    ).rejects.toBeInstanceOf(BankAccountNotFoundError);
  });

  it('applies amount and daily limits', async () => {
    const fixture = makeFixture();
    const useCase = new CreateWithdrawalUseCase(fixture.unitOfWork);

    await expect(
      useCase.execute({
        storeId: fixture.store.id,
        bankAccountId: fixture.bankAccount.id,
        amount: 999,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawalAmountError);

    fixture.dailyCount = 10;
    await expect(
      useCase.execute({
        storeId: fixture.store.id,
        bankAccountId: fixture.bankAccount.id,
        amount: 10_000,
      }),
    ).rejects.toBeInstanceOf(WithdrawalLimitExceededError);
  });

  it('completes a withdrawal and deducts blocked balance', async () => {
    const fixture = makeFixture({ available: 20_000 });
    const created = await new CreateWithdrawalUseCase(fixture.unitOfWork).execute({
      storeId: fixture.store.id,
      bankAccountId: fixture.bankAccount.id,
      amount: 10_000,
    });

    const result = await new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
      withdrawalId: created.withdrawal.id,
      storeId: fixture.store.id,
      pixE2eId: 'E2E-test',
    });

    expect(result.withdrawal.status).toBe(WithdrawalStatus.COMPLETED);
    expect(result.withdrawal.pixE2eId).toBe('E2E-test');
    expect(result.account.available).toBe(10_000);
    expect(result.account.blocked).toBe(0);
    expect(fixture.accountRepository.findByIdForUpdate).toHaveBeenCalledWith(fixture.account.id);
    expect(fixture.transactions.map((tx) => tx.type)).toEqual([
      TransactionType.WITHDRAWAL_RESERVED,
      TransactionType.WITHDRAWAL_SENT,
    ]);
    // "Saldo apos" e o total da conta em todo lancamento: reservar nao tira
    // dinheiro da loja, enviar tira.
    expect(fixture.transactions.map((tx) => tx.balanceAfter)).toEqual([20_000, 10_000]);
  });

  it('fails a withdrawal and returns blocked balance to available', async () => {
    const fixture = makeFixture({ available: 20_000 });
    const created = await new CreateWithdrawalUseCase(fixture.unitOfWork).execute({
      storeId: fixture.store.id,
      bankAccountId: fixture.bankAccount.id,
      amount: 10_000,
    });

    const result = await new FailWithdrawalUseCase(fixture.unitOfWork).execute({
      withdrawalId: created.withdrawal.id,
      storeId: fixture.store.id,
      reason: 'bank rejected',
    });

    expect(result.withdrawal.status).toBe(WithdrawalStatus.FAILED);
    expect(result.withdrawal.failedReason).toBe('bank rejected');
    expect(result.account.available).toBe(20_000);
    expect(result.account.blocked).toBe(0);
    expect(fixture.accountRepository.findByIdForUpdate).toHaveBeenCalledWith(fixture.account.id);
    expect(fixture.transactions.at(-1)?.type).toBe(TransactionType.WITHDRAWAL_REVERSED);
  });

  it('returns enriched withdrawal detail with Pix account, ledger and timeline', async () => {
    const fixture = makeFixture({ available: 20_000 });
    const created = await new CreateWithdrawalUseCase(fixture.unitOfWork).execute({
      storeId: fixture.store.id,
      bankAccountId: fixture.bankAccount.id,
      amount: 10_000,
    });
    await new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
      withdrawalId: created.withdrawal.id,
      storeId: fixture.store.id,
      pixE2eId: 'E2E-test',
    });

    const result = await new GetWithdrawalUseCase(fixture.unitOfWork).execute({
      storeId: fixture.store.id,
      withdrawalId: created.withdrawal.id,
      environment: Environment.TEST,
    });

    expect(result.bankAccount?.id).toBe(fixture.bankAccount.id);
    expect(result.transactions.map((transaction) => transaction.type)).toEqual([
      TransactionType.WITHDRAWAL_RESERVED,
      TransactionType.WITHDRAWAL_SENT,
    ]);
    expect(result.timeline.map((event) => event.type)).toEqual(
      expect.arrayContaining(['CREATED', 'RESERVED', 'SENT']),
    );
  });

  it('returns withdrawal summary and forwards search filters', async () => {
    const fixture = makeFixture();
    const withdrawal = Withdrawal.create({
      accountId: fixture.account.id,
      bankAccountId: fixture.bankAccount.id,
      amount: 10_000,
      fee: 199,
    });

    const withdrawalRepository = {
      list: vi.fn().mockResolvedValue({
        withdrawals: [withdrawal],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        summary: {
          totalCount: 1,
          totalAmount: 10_000,
          totalFee: 199,
          totalNetAmount: 9_801,
          pendingCount: 1,
          processingCount: 0,
          completedCount: 0,
          failedCount: 0,
          pendingOrProcessingAmount: 10_000,
          completedNetAmount: 0,
          failedAmount: 0,
        },
      }),
    };
    const accountRepository = {
      findByStoreIdAndEnvironment: vi.fn().mockResolvedValue(fixture.account),
    };

    const result = await new ListWithdrawalsUseCase(
      withdrawalRepository as any,
      accountRepository as any,
    ).execute({
      storeId: fixture.store.id,
      q: '12345678',
      status: WithdrawalStatus.PENDING,
      environment: Environment.TEST,
    });

    expect(withdrawalRepository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: fixture.account.id,
        q: '12345678',
        status: WithdrawalStatus.PENDING,
      }),
    );
    expect(result.summary.pendingOrProcessingAmount).toBe(10_000);
  });

  it('refuses a caller with no environment from simulating a LIVE withdrawal', async () => {
    const fixture = makeFixture({
      liveAvailable: 20_000,
      liveStatus: StoreLiveStatus.APPROVED,
    });
    const created = await createLiveWithdrawal(fixture);

    // Fail closed: a caller-initiated path that forgot to say who it is does
    // not get the benefit of the doubt, even with the store approved.
    await expect(
      new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
        withdrawalId: created.withdrawal.id,
        storeId: fixture.store.id,
        simulation: true,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    await expect(
      new FailWithdrawalUseCase(fixture.unitOfWork).execute({
        withdrawalId: created.withdrawal.id,
        storeId: fixture.store.id,
        reason: 'simulated fail',
        simulation: true,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(fixture.liveAccount.blocked).toBe(10_000);
  });

  it('refuses a TEST caller from simulating a LIVE withdrawal', async () => {
    const fixture = makeFixture({
      liveAvailable: 20_000,
      liveStatus: StoreLiveStatus.APPROVED,
    });
    const created = await createLiveWithdrawal(fixture);

    await expect(
      new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
        withdrawalId: created.withdrawal.id,
        storeId: fixture.store.id,
        simulation: true,
        callerEnvironment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);
  });

  it('refuses a LIVE simulation while the desk has not enabled the store', async () => {
    const fixture = makeFixture({
      liveAvailable: 20_000,
      liveStatus: StoreLiveStatus.APPROVED,
    });
    const created = await createLiveWithdrawal(fixture);

    // A ordem e a real, e nao ha outra: o saque nasceu com a loja aberta,
    // porque desde o gate da saida de dinheiro uma loja fechada nao cria saque
    // nenhum. Quem fecha depois e a mesa, e e ai que a pergunta desta suite
    // comeca a existir.
    fixture.store.suspendLive('mesa suspendeu depois do saque criado');

    // The answer is STORE_LIVE_NOT_ENABLED, not LIVE_ENVIRONMENT_NOT_ALLOWED:
    // simulating in LIVE now follows the same rule as charging in LIVE, and
    // two different answers to the same question is what this removed.
    await expect(
      new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
        withdrawalId: created.withdrawal.id,
        storeId: fixture.store.id,
        simulation: true,
        callerEnvironment: Environment.LIVE,
      }),
    ).rejects.toBeInstanceOf(StoreLiveNotEnabledError);

    expect(fixture.liveAccount.blocked).toBe(10_000);
  });

  it('completes a LIVE withdrawal out of the LIVE ledger, without touching TEST', async () => {
    const fixture = makeFixture({
      available: 100_000,
      liveAvailable: 20_000,
      liveStatus: StoreLiveStatus.APPROVED,
    });
    const created = await createLiveWithdrawal(fixture);

    const result = await new CompleteWithdrawalUseCase(fixture.unitOfWork).execute({
      withdrawalId: created.withdrawal.id,
      storeId: fixture.store.id,
      simulation: true,
      callerEnvironment: Environment.LIVE,
    });

    expect(result.withdrawal.status).toBe(WithdrawalStatus.COMPLETED);

    // The reservation left the LIVE ledger and the payout cleared it there.
    expect(fixture.liveAccount.available).toBe(10_000);
    expect(fixture.liveAccount.blocked).toBe(0);

    // And the TEST ledger never moved -- not by a cent, in either direction.
    expect(fixture.account.available).toBe(100_000);
    expect(fixture.account.blocked).toBe(0);
    expect(
      fixture.transactions.every((transaction) => transaction.accountId === 'account-live-1'),
    ).toBe(true);
  });

  it('reverses a failed LIVE withdrawal back into the LIVE ledger only', async () => {
    const fixture = makeFixture({
      available: 100_000,
      liveAvailable: 20_000,
      liveStatus: StoreLiveStatus.APPROVED,
    });
    const created = await createLiveWithdrawal(fixture);

    await new FailWithdrawalUseCase(fixture.unitOfWork).execute({
      withdrawalId: created.withdrawal.id,
      storeId: fixture.store.id,
      reason: 'simulated fail',
      simulation: true,
      callerEnvironment: Environment.LIVE,
    });

    expect(fixture.liveAccount.available).toBe(20_000);
    expect(fixture.liveAccount.blocked).toBe(0);
    expect(fixture.account.available).toBe(100_000);
    expect(fixture.account.blocked).toBe(0);
  });
});

/** Um saque LIVE ja reservado, que e o ponto de partida das simulacoes. */
async function createLiveWithdrawal(fixture: ReturnType<typeof makeFixture>) {
  return new CreateWithdrawalUseCase(fixture.unitOfWork).execute({
    storeId: fixture.store.id,
    bankAccountId: fixture.bankAccount.id,
    amount: 10_000,
    environment: Environment.LIVE,
  });
}

function makeFixture(
  options: {
    available?: number;
    liveAvailable?: number;
    liveStatus?: StoreLiveStatus;
    bankAccountVerified?: boolean;
    bankAccountStoreId?: string;
  } = {},
) {
  const store = Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Store',
    slug: 'store',
    isActive: true,
    liveStatus: options.liveStatus ?? StoreLiveStatus.NOT_REQUESTED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 1 }),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // Duas contas, uma por ambiente -- como o schema realmente e desde a fatia 2.
  // Uma so conta no fixture nao consegue provar que LIVE nao encosta no TEST.
  const account = Account.reconstitute({
    id: 'account-1',
    storeId: store.id,
    environment: Environment.TEST,
    available: options.available ?? 100_000,
    pending: 0,
    blocked: 0,
    currency: 'BRL',
    updatedAt: new Date(),
  });
  const liveAccount = Account.reconstitute({
    id: 'account-live-1',
    storeId: store.id,
    environment: Environment.LIVE,
    available: options.liveAvailable ?? 100_000,
    pending: 0,
    blocked: 0,
    currency: 'BRL',
    updatedAt: new Date(),
  });
  const accountsByEnvironment = {
    [Environment.TEST]: account,
    [Environment.LIVE]: liveAccount,
  };
  const bankAccount = BankAccount.reconstitute({
    id: 'bank-1',
    storeId: options.bankAccountStoreId ?? store.id,
    pixKey: '12345678901',
    pixKeyType: PixKeyType.CPF,
    holderName: 'Merchant',
    holderDocument: '12345678901',
    isDefault: true,
    isVerified: options.bankAccountVerified ?? true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const withdrawals = new Map<string, Withdrawal>();
  const transactions: Transaction[] = [];
  const outbox: OutboxEvent[] = [];
  let dailyAmount = 0;
  let dailyCount = 0;
  const findAccount = (id: string) =>
    [account, liveAccount].find((candidate) => candidate.id === id) ?? null;

  const accountFor = (storeId: string, environment?: Environment) =>
    storeId === store.id ? accountsByEnvironment[environment ?? Environment.TEST] : null;

  const accountRepository = {
    findByStoreIdAndEnvironment: vi.fn(async (storeId: string, environment?: Environment) =>
      accountFor(storeId, environment),
    ),
    findByStoreIdAndEnvironmentForUpdate: vi.fn(
      async (storeId: string, environment?: Environment) => accountFor(storeId, environment),
    ),
    findById: vi.fn(async (id: string) => findAccount(id)),
    findByIdForUpdate: vi.fn(async (id: string) => findAccount(id)),
    update: vi.fn(async () => undefined),
  };

  const repos = {
    storeRepository: {
      findById: async (id: string) => (id === store.id ? store : null),
    },
    accountRepository,
    bankAccountRepository: {
      findById: async (id: string) => (id === bankAccount.id ? bankAccount : null),
      findUsageByStoreId: async () => ({}),
    },
    withdrawalRepository: {
      save: async (withdrawal: Withdrawal) => {
        withdrawals.set(withdrawal.id, withdrawal);
      },
      update: async (withdrawal: Withdrawal) => {
        withdrawals.set(withdrawal.id, withdrawal);
      },
      findById: async (id: string) => withdrawals.get(id) ?? null,
      findByIdForUpdate: async (id: string) => withdrawals.get(id) ?? null,
      findByIdAndAccountId: async (id: string, accountId: string) => {
        const withdrawal = withdrawals.get(id);
        return withdrawal?.accountId === accountId ? withdrawal : null;
      },
      countCreatedInRange: async () => dailyCount,
      sumAmountCreatedInRange: async () => dailyAmount,
    },
    transactionRepository: {
      save: async (transaction: Transaction) => {
        transactions.push(transaction);
      },
      findByReference: async (referenceType: string, referenceId: string) =>
        transactions.filter(
          (transaction) =>
            transaction.referenceType === referenceType && transaction.referenceId === referenceId,
        ),
    },
    outboxWriter: {
      save: async (event: OutboxEvent) => {
        outbox.push(event);
      },
    },
  } as unknown as ITransactedRepositories;

  const unitOfWork: IUnitOfWork = {
    execute: async (work) => work(repos),
  };

  return {
    store,
    account,
    liveAccount,
    bankAccount,
    withdrawals,
    transactions,
    outbox,
    accountRepository,
    unitOfWork,
    get dailyAmount() {
      return dailyAmount;
    },
    set dailyAmount(value: number) {
      dailyAmount = value;
    },
    get dailyCount() {
      return dailyCount;
    },
    set dailyCount(value: number) {
      dailyCount = value;
    },
  };
}
