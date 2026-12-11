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
import { InternalInvariantError } from '../../domain/errors/internal-invariant.error';
import { PaymentAlreadyDisputedError } from '../../domain/errors/payment-already-disputed.error';
import { PaymentNotDisputableError } from '../../domain/errors/payment-not-disputable.error';
import { ITransactedRepositories } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import {
  DeskDisputeView,
  DisputeView,
  emitDisputeEvent,
  toDisputeView,
} from '../services/dispute-view';

/** Whose Disputa a merchant call may touch: its store and its environment. */
export interface DisputeCallerScope {
  storeId: string;
  environment: Environment;
  disputeId: string;
}

/**
 * The Disputa, if it is the caller's: of the caller's store and environment,
 * or not found. Another store's or environment's Disputa is a 404, never a
 * 403 -- the caller does not learn it exists.
 */
export function inScope(dispute: Dispute | null, scope: DisputeCallerScope): Dispute {
  if (!dispute || dispute.storeId !== scope.storeId || dispute.environment !== scope.environment) {
    throw new DisputeNotFoundError(scope.disputeId);
  }
  return dispute;
}

/** The Disputa a caller may act on, under its row lock (see `inScope`). */
export async function lockScopedDispute(
  repos: Pick<ITransactedRepositories, 'disputeRepository'>,
  scope: DisputeCallerScope,
): Promise<Dispute> {
  return inScope(await repos.disputeRepository.findByIdForUpdate(scope.disputeId), scope);
}

/**
 * A Disputa whose payment is not there: the foreign key makes it impossible,
 * so it is a broken invariant (500), not a 404.
 */
export function disputedPaymentMissing(dispute: Dispute): InternalInvariantError {
  return new InternalInvariantError(
    `Dispute ${dispute.id} points at payment ${dispute.paymentId}, which is not there`,
  );
}

/**
 * A ledger line about a Disputa: `referenceType` `DISPUTE`, and the
 * description names the Disputa by the first block of its id, like the other
 * lines name their payment or refund.
 */
export function disputeLedgerEntry(input: {
  accountId: string;
  dispute: Dispute;
  type: TransactionType;
  amount: number;
  balanceAfter: number;
  label: string;
}): Transaction {
  return Transaction.create({
    accountId: input.accountId,
    type: input.type,
    amount: input.amount,
    netAmount: input.amount,
    balanceAfter: input.balanceAfter,
    referenceType: 'DISPUTE',
    referenceId: input.dispute.id,
    description: `${input.label} (#${input.dispute.id.split('-')[0]})`,
  });
}

/**
 * Open a Disputa on a payment the caller already holds under its row lock,
 * in the caller's transaction (docs/adr/0015). Who may open it -- the TEST
 * simulation or the issuer the Cartao de teste scheduled -- is the caller's
 * rule; what may be disputed and how the money moves is this one:
 *
 * - only an approved CREDIT_CARD payment (CONFIRMED, or RELEASED: most
 *   Disputas come after the settlement), not fully refunded and without a
 *   Disputa is disputable. The payment keeps its status;
 * - the amount is the gross not yet refunded -- there is no partial Disputa;
 * - the amount moves from `available` to `blocked`, and the Tarifa de Disputa
 *   leaves `available`, which may go negative. `pending` is never touched: it
 *   holds only the payment's net, and the release moves it later;
 * - `DISPUTE_OPENED` and `FEE_CHARGED` go to the ledger and `dispute.opened`
 *   to the outbox, in the same transaction.
 *
 * A payment that cannot be disputed is refused before anything is written.
 */
export async function openDispute(
  repos: ITransactedRepositories,
  payment: Payment,
  input: { reason?: string; requestId?: string },
): Promise<DisputeView> {
  if (!payment.isCard()) {
    throw new PaymentNotDisputableError(payment.id, 'only card payments can be disputed');
  }
  if (!payment.isConfirmed() && !payment.isReleased()) {
    throw new PaymentNotDisputableError(
      payment.id,
      `only CONFIRMED or RELEASED card payments can be disputed, this one is ${payment.status}`,
    );
  }
  const amount = payment.amount - payment.totalRefunded;
  if (amount <= 0) {
    throw new PaymentNotDisputableError(payment.id, 'it was refunded in full');
  }
  if (await repos.disputeRepository.findByPaymentId(payment.id)) {
    throw new PaymentAlreadyDisputedError(payment.id);
  }

  const dispute = Dispute.open({
    storeId: payment.storeId,
    environment: payment.environment,
    paymentId: payment.id,
    amount,
    reason: input.reason,
    currency: payment.currency,
  });

  const account = await repos.accountRepository.findByStoreIdAndEnvironmentForUpdate(
    payment.storeId,
    payment.environment,
  );
  if (!account) {
    throw new AccountNotFoundError(payment.storeId);
  }

  account.holdForDispute(dispute.amount);
  await repos.disputeRepository.create(dispute);
  await repos.transactionRepository.save(
    disputeLedgerEntry({
      accountId: account.id,
      dispute,
      type: TransactionType.DISPUTE_OPENED,
      amount: dispute.amount,
      balanceAfter: account.totalBalance,
      label: 'Disputa aberta',
    }),
  );

  account.chargeFee(dispute.fee);
  await repos.transactionRepository.save(
    disputeLedgerEntry({
      accountId: account.id,
      dispute,
      type: TransactionType.FEE_CHARGED,
      amount: dispute.fee,
      balanceAfter: account.totalBalance,
      label: 'Tarifa de Disputa',
    }),
  );
  await repos.accountRepository.update(account);

  payment.attachDispute(dispute.toSummary());
  return emitDisputeEvent(repos.outboxWriter, {
    eventType: 'dispute.opened',
    dispute,
    payment,
    requestId: input.requestId,
  });
}

/**
 * Close a locked Disputa as WON or LOST and settle the held amount, in the
 * caller's transaction. One path for every decider -- the simulation, the
 * deadline in the worker and the desk -- so the ledger and the event are the
 * same whoever decides.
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
    disputeLedgerEntry({
      accountId: account.id,
      dispute,
      type: won ? TransactionType.DISPUTE_WON : TransactionType.DISPUTE_LOST,
      amount: dispute.amount,
      balanceAfter: account.totalBalance,
      label: won ? 'Disputa ganha' : 'Disputa perdida',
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
    throw disputedPaymentMissing(dispute);
  }
  payment.attachDispute(dispute.toSummary());
  return payment;
}

/**
 * The desk's view of Disputas from any store: each with its store and its
 * payment, read a store at a time because the payment repository is scoped by
 * store.
 */
export async function toDeskViews(
  repos: Pick<ITransactedRepositories, 'paymentRepository' | 'storeRepository'>,
  disputes: Dispute[],
): Promise<DeskDisputeView[]> {
  const storeIds = [...new Set(disputes.map((dispute) => dispute.storeId))];
  const stores = storeIds.length ? await repos.storeRepository.findByIds(storeIds) : [];
  const storeById = new Map(stores.map((store) => [store.id, store]));

  const paymentById = new Map<string, Payment>();
  for (const storeId of storeIds) {
    const ids = disputes
      .filter((dispute) => dispute.storeId === storeId)
      .map((dispute) => dispute.paymentId);
    for (const payment of await repos.paymentRepository.findByIdsAndStoreId(ids, storeId)) {
      paymentById.set(payment.id, payment);
    }
  }

  return disputes.map((dispute) => {
    const payment = paymentById.get(dispute.paymentId);
    if (!payment) {
      throw disputedPaymentMissing(dispute);
    }
    payment.attachDispute(dispute.toSummary());
    const store = storeById.get(dispute.storeId);
    return {
      ...toDisputeView(dispute, payment),
      store: { id: dispute.storeId, name: store?.name ?? '', slug: store?.slug ?? '' },
    };
  });
}
