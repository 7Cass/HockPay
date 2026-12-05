import { AccountObject } from '../../domain/entities/account.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { WithdrawalObject } from '../../domain/entities/withdrawal.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { InvalidWithdrawalStatusError } from '../../domain/errors/invalid-withdrawal-status.error';
import { WithdrawalNotFoundError } from '../../domain/errors/withdrawal-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { assertLiveSimulationAllowed } from '../services/live-environment-guard';
import { Environment } from '../../domain/value-objects/environment.vo';
import { sanitizeWithdrawal } from './create-withdrawal.use-case';

export interface IFailWithdrawalInput {
  withdrawalId: string;
  storeId?: string;
  requestId?: string;
  reason: string;
  /**
   * Marks a caller-initiated simulation. The worker does not set it: moving a
   * withdrawal the store legitimately requested is the queue doing its job,
   * not a caller operating in LIVE.
   */
  simulation?: boolean;
  /**
   * Environment of the caller. Optional in the type because the worker has no
   * caller to speak of -- but under `simulation` the guard fails closed on its
   * absence, so a request path that forgets it is refused, not waved through.
   */
  callerEnvironment?: Environment;
}

export interface IFailWithdrawalOutput {
  withdrawal: WithdrawalObject;
  account: AccountObject;
}

export class FailWithdrawalUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IFailWithdrawalInput): Promise<IFailWithdrawalOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const withdrawal = await repos.withdrawalRepository.findByIdForUpdate(input.withdrawalId);
      if (!withdrawal) throw new WithdrawalNotFoundError(input.withdrawalId);

      const account = await repos.accountRepository.findByIdForUpdate(withdrawal.accountId);
      if (!account) throw new AccountNotFoundError(withdrawal.accountId);
      if (input.storeId && account.storeId !== input.storeId) {
        throw new WithdrawalNotFoundError(input.withdrawalId);
      }

      if (input.simulation) {
        // Simulating in LIVE follows the same rule as charging in LIVE: the
        // desk must have the store enabled. Keeping a second answer to "can I
        // simulate in LIVE?" is inviting the next person to pick the wrong one.
        await assertLiveSimulationAllowed(
          repos,
          account.storeId,
          withdrawal.environment,
          input.callerEnvironment,
        );
      }

      if (withdrawal.isTerminal()) {
        throw new InvalidWithdrawalStatusError(`Withdrawal ${withdrawal.id} is already terminal`);
      }

      withdrawal.fail(input.reason);
      account.unblock(withdrawal.amount);

      await repos.withdrawalRepository.update(withdrawal);
      await repos.accountRepository.update(account);
      await repos.transactionRepository.save(
        Transaction.create({
          accountId: account.id,
          type: TransactionType.WITHDRAWAL_REVERSED,
          amount: withdrawal.amount,
          fee: 0,
          netAmount: withdrawal.amount,
          balanceAfter: account.totalBalance,
          referenceType: 'WITHDRAWAL',
          referenceId: withdrawal.id,
          description: `Withdrawal reversed ${withdrawal.id}`,
        }),
      );
      await repos.outboxWriter.save(
        OutboxEvent.create({
          aggregateType: 'Withdrawal',
          aggregateId: withdrawal.id,
          eventType: 'withdrawal.failed',
          requestId: input.requestId,
          storeId: account.storeId,
          environment: withdrawal.environment,
          payload: sanitizeWithdrawal(account.storeId, withdrawal.toObject()),
        }),
      );

      return {
        withdrawal: withdrawal.toObject(),
        account: account.toObject(),
      };
    });
  }
}
