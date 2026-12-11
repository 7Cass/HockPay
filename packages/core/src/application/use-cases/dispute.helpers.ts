import {
  DISPUTE_STATUS,
  Dispute,
  DisputeDecisionInput,
  DisputeOutcome,
} from '../../domain/entities/dispute.entity';
import { Payment } from '../../domain/entities/payment.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { DisputeNotFoundError } from '../../domain/errors/dispute-not-found.error';
import { DisputeView, emitDisputeEvent } from '../services/dispute-view';
import { InternalInvariantError } from '../../domain/errors/internal-invariant.error';
import { ITransactedRepositories } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';

/**
 * The Disputa a caller may act on, under its row lock: of the caller's store
 * and environment, or not found. Another store's or environment's Disputa is
 * a 404, never a 403 -- the caller does not learn it exists.
 */
export async function lockScopedDispute(
  repos: Pick<ITransactedRepositories, 'disputeRepository'>,
  scope: { storeId: string; environment: Environment; disputeId: string },
): Promise<Dispute> {
  const dispute = await repos.disputeRepository.findByIdForUpdate(scope.disputeId);
  if (!dispute || dispute.storeId !== scope.storeId || dispute.environment !== scope.environment) {
    throw new DisputeNotFoundError(scope.disputeId);
  }
  return dispute;
}

/**
 * Close a locked Disputa as WON or LOST and settle the held amount, in the
 * caller's transaction. One path for every decider -- the simulation today,
 * the deadline in the worker and the desk next -- so the ledger and the event
 * are the same whoever decides.
 *
 * WON moves the amount from `blocked` back to `available` (`DISPUTE_WON`);
 * LOST removes it from `blocked` (`DISPUTE_LOST`). The Tarifa de Disputa never
 * comes back, and neither does the payment's fee.
 */
export async function closeDispute(
  repos: ITransactedRepositories,
  input: {
    dispute: Dispute;
    outcome: DisputeOutcome;
    decision: DisputeDecisionInput;
    requestId?: string;
  },
): Promise<{ dispute: DisputeView; payment: Payment }> {
  const { dispute } = input;
  dispute.close(input.outcome, input.decision);

  const account = await repos.accountRepository.findByStoreIdAndEnvironmentForUpdate(
    dispute.storeId,
    dispute.environment,
  );
  if (!account) {
    throw new AccountNotFoundError(dispute.storeId);
  }

  const won = input.outcome === DISPUTE_STATUS.WON;
  if (won) {
    account.unblock(dispute.amount);
  } else {
    account.deductFromBlocked(dispute.amount);
  }
  await repos.accountRepository.update(account);
  await repos.disputeRepository.update(dispute);
  await repos.transactionRepository.save(
    Transaction.create({
      accountId: account.id,
      type: won ? TransactionType.DISPUTE_WON : TransactionType.DISPUTE_LOST,
      amount: dispute.amount,
      netAmount: dispute.amount,
      balanceAfter: account.totalBalance,
      referenceType: 'DISPUTE',
      referenceId: dispute.id,
      description: `${won ? 'Disputa ganha' : 'Disputa perdida'} (#${dispute.id.split('-')[0]})`,
    }),
  );

  const payment = await readDisputedPayment(repos, dispute);
  const view = await emitDisputeEvent(repos.outboxWriter, {
    eventType: won ? 'dispute.won' : 'dispute.lost',
    dispute,
    payment,
    requestId: input.requestId,
  });

  return { dispute: view, payment };
}

/**
 * The payment of a Disputa, pointing at the Disputa as it stands now: the
 * repository reads the summary from the database, which inside this
 * transaction may be one step behind.
 */
export async function readDisputedPayment(
  repos: Pick<ITransactedRepositories, 'paymentRepository'>,
  dispute: Dispute,
): Promise<Payment> {
  const [payment] = await repos.paymentRepository.findByIdsAndStoreId(
    [dispute.paymentId],
    dispute.storeId,
  );
  if (!payment) {
    throw new InternalInvariantError(
      `Dispute ${dispute.id} points at payment ${dispute.paymentId}, which is not there`,
    );
  }
  payment.attachDispute(dispute.toSummary());
  return payment;
}
