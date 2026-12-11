import { Dispute } from '../../domain/entities/dispute.entity';
import { PaymentObject } from '../../domain/entities/payment.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { PaymentAlreadyDisputedError } from '../../domain/errors/payment-already-disputed.error';
import { PaymentNotDisputableError } from '../../domain/errors/payment-not-disputable.error';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView, emitDisputeEvent } from '../services/dispute-view';
import { assertTestOnlySimulation } from '../services/live-environment-guard';

export interface IOpenDisputeInput {
  storeId: string;
  paymentId: string;
  /** A Motivo da Disputa; `fraudulent` when absent. */
  reason?: string;
  /** Environment of the caller (API key or session). Must be TEST. */
  callerEnvironment?: Environment;
  requestId?: string;
  /**
   * Set by the worker, never by a request: the issuer opening the Disputa the
   * Cartao de teste scheduled. It runs in TEST and LIVE and skips the
   * TEST-only rule of the simulation, as the settlement skips the LIVE gate.
   */
  systemInitiated?: boolean;
}

export interface IOpenDisputeOutput {
  dispute: DisputeView;
  payment: PaymentObject;
}

/**
 * Use Case: open a Disputa on a card payment (docs/adr/0015).
 *
 * Two callers: the TEST simulation (`POST /payments/:id/simulate/dispute`)
 * and the worker, for the Disputa the Cartao de teste scheduled
 * (`OpenScheduledDisputeUseCase`, `systemInitiated`).
 *
 * Under the payment's row lock, so a refund and an opening on the same payment
 * run one after the other:
 * - only an approved CREDIT_CARD payment (CONFIRMED, or RELEASED: most
 *   Disputas come after the settlement), not fully refunded and without a
 *   Disputa is disputable. The payment keeps its status;
 * - the amount is the gross not yet refunded -- there is no partial Disputa;
 * - the amount moves from `available` to `blocked`, and the Tarifa de Disputa
 *   leaves `available`, which may go negative. `pending` is never touched: it
 *   holds only the payment's net, and the release moves it later;
 * - `DISPUTE_OPENED` and `FEE_CHARGED` go to the ledger and `dispute.opened`
 *   to the outbox, in the same transaction.
 */
export class OpenDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IOpenDisputeInput): Promise<IOpenDisputeOutput> {
    return this.unitOfWork.execute((repos) => this.executeInTransaction(input, repos));
  }

  async executeInTransaction(
    input: IOpenDisputeInput,
    repos: ITransactedRepositories,
  ): Promise<IOpenDisputeOutput> {
    const payment = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
      input.paymentId,
      input.storeId,
    );
    if (!payment) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    if (!input.systemInitiated) {
      assertTestOnlySimulation(payment.environment, input.callerEnvironment);
    }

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
      Transaction.create({
        accountId: account.id,
        type: TransactionType.DISPUTE_OPENED,
        amount: dispute.amount,
        netAmount: dispute.amount,
        balanceAfter: account.totalBalance,
        referenceType: 'DISPUTE',
        referenceId: dispute.id,
        description: `Disputa aberta (#${shortId(dispute.id)})`,
      }),
    );

    account.chargeFee(dispute.fee);
    await repos.transactionRepository.save(
      Transaction.create({
        accountId: account.id,
        type: TransactionType.FEE_CHARGED,
        amount: dispute.fee,
        netAmount: dispute.fee,
        balanceAfter: account.totalBalance,
        referenceType: 'DISPUTE',
        referenceId: dispute.id,
        description: `Tarifa de Disputa (#${shortId(dispute.id)})`,
      }),
    );
    await repos.accountRepository.update(account);

    payment.attachDispute(dispute.toSummary());
    const view = await emitDisputeEvent(repos.outboxWriter, {
      eventType: 'dispute.opened',
      dispute,
      payment,
      requestId: input.requestId,
    });

    return { dispute: view, payment: payment.toObject() };
  }
}

function shortId(id: string): string {
  return id.split('-')[0];
}
