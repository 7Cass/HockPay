import { describe, expect, it } from 'vitest';
import { Account } from '../../domain/entities/account.entity';
import { Withdrawal, WithdrawalStatus } from '../../domain/entities/withdrawal.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { InvalidWithdrawalStatusError } from '../../domain/errors/invalid-withdrawal-status.error';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { CompleteWithdrawalUseCase } from './complete-withdrawal.use-case';
import { FailWithdrawalUseCase } from './fail-withdrawal.use-case';
import { MarkWithdrawalProcessingUseCase } from './mark-withdrawal-processing.use-case';
import { RecordWithdrawalProcessingErrorUseCase } from './record-withdrawal-processing-error.use-case';

/**
 * Uma linha de saque com a semantica que importa do Postgres em READ
 * COMMITTED: leitura simples ve o ultimo commit, `FOR UPDATE` e `UPDATE`
 * esperam o lock de quem esta com a linha, e a escrita so aparece para os
 * outros no commit. E o bastante para reproduzir a corrida entre o worker e o
 * "simular conclusao" do lojista sem banco.
 */
function makeWithdrawalRow(status: WithdrawalStatus) {
  const now = new Date();
  let committed = Withdrawal.reconstitute({
    id: 'withdrawal-1',
    accountId: 'account-1',
    bankAccountId: 'bank-1',
    amount: 10_000,
    fee: 0,
    netAmount: 10_000,
    status,
    processingAttempts: 1,
    createdAt: now,
    updatedAt: now,
  }).toObject();
  let lock: Promise<void> | null = null;

  const account = Account.reconstitute({
    id: 'account-1',
    storeId: 'store-1',
    available: 0,
    pending: 0,
    blocked: 10_000,
    currency: 'BRL',
    environment: Environment.TEST,
    updatedAt: now,
  });

  function unitOfWork(beforeCommit?: Promise<void>): IUnitOfWork {
    return {
      execute: async (work) => {
        let release: (() => void) | null = null;
        let written: ReturnType<Withdrawal['toObject']> | null = null;
        const acquire = async () => {
          if (release) return;
          while (lock) await lock;
          lock = new Promise<void>((resolve) => {
            release = () => {
              lock = null;
              resolve();
            };
          });
        };
        const read = () => Withdrawal.reconstitute({ ...committed });

        const repos = {
          withdrawalRepository: {
            findById: async () => read(),
            findByIdForUpdate: async () => {
              await acquire();
              return read();
            },
            update: async (withdrawal: Withdrawal) => {
              await acquire();
              written = withdrawal.toObject();
            },
          },
          accountRepository: {
            findById: async () => account,
            findByIdForUpdate: async () => account,
            update: async () => undefined,
          },
          transactionRepository: { save: async () => undefined },
          outboxWriter: { save: async () => undefined },
        } as unknown as ITransactedRepositories;

        try {
          const result = await work(repos);
          if (beforeCommit) await beforeCommit;
          if (written) committed = written;
          return result;
        } finally {
          (release as (() => void) | null)?.();
        }
      },
    };
  }

  return {
    account,
    unitOfWork,
    get status() {
      return committed.status;
    },
  };
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('withdrawal processing vs. a merchant closing the same withdrawal', () => {
  it.each([
    ['complete', WithdrawalStatus.COMPLETED],
    ['fail', WithdrawalStatus.FAILED],
  ] as const)(
    'does not reopen a withdrawal the merchant %s-d while the worker recorded a payout error',
    async (action, terminal) => {
      const row = makeWithdrawalRow(WithdrawalStatus.PROCESSING);
      const merchantCommit = gate();

      // O lojista trava a linha e fecha o saque, mas ainda nao fez commit.
      const merchant =
        action === 'complete'
          ? new CompleteWithdrawalUseCase(row.unitOfWork(merchantCommit.opened)).execute({
              withdrawalId: 'withdrawal-1',
              pixE2eId: 'E2E-merchant',
            })
          : new FailWithdrawalUseCase(row.unitOfWork(merchantCommit.opened)).execute({
              withdrawalId: 'withdrawal-1',
              reason: 'merchant',
            });
      await tick();

      // O payout do worker falhou e ele registra a nova tentativa no meio disso.
      const worker = new RecordWithdrawalProcessingErrorUseCase(row.unitOfWork()).execute({
        withdrawalId: 'withdrawal-1',
        error: 'simulated payout failure',
        nextProcessAt: new Date(Date.now() + 60_000),
      });
      await tick();

      merchantCommit.open();
      await merchant;

      await expect(worker).rejects.toBeInstanceOf(InvalidWithdrawalStatusError);
      expect(row.status).toBe(terminal);
    },
  );

  it('does not move a withdrawal back to PROCESSING after the merchant completed it', async () => {
    const row = makeWithdrawalRow(WithdrawalStatus.PENDING);
    const merchantCommit = gate();

    const merchant = new CompleteWithdrawalUseCase(row.unitOfWork(merchantCommit.opened)).execute({
      withdrawalId: 'withdrawal-1',
      pixE2eId: 'E2E-merchant',
    });
    await tick();

    const worker = new MarkWithdrawalProcessingUseCase(row.unitOfWork()).execute({
      withdrawalId: 'withdrawal-1',
    });
    await tick();

    merchantCommit.open();
    await merchant;

    await expect(worker).rejects.toBeInstanceOf(InvalidWithdrawalStatusError);
    expect(row.status).toBe(WithdrawalStatus.COMPLETED);
  });
});
