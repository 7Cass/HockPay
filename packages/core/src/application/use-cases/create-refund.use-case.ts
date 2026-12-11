import { Refund, RefundObject } from '../../domain/entities/refund.entity';
import { PaymentObject } from '../../domain/entities/payment.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { InvalidRefundAmountError } from '../../domain/errors/invalid-refund-amount.error';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { RefundBlockedByDisputeError } from '../../domain/errors/refund-blocked-by-dispute.error';
import { DISPUTE_STATUS } from '../../domain/entities/dispute.entity';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import {
  assertCallerCanMutateEnvironment,
  assertLiveEnvironmentEnabledById,
} from '../services/live-environment-guard';
import { paymentEventPayload } from '../services/payment-attempt-context.service';

export interface ICreateRefundInput {
  storeId: string;
  paymentId: string;
  requestId?: string;
  amount: number;
  reason?: string;
  callerEnvironment?: Environment;
  /**
   * The desk refunding on behalf of a store it has closed. See the same field
   * on `ICreateWithdrawalInput` -- a suspended store stops moving money by
   * itself, and the desk is what keeps its money from being stranded.
   */
  operatorInitiated?: boolean;
}

export interface ICreateRefundOutput {
  refund: RefundObject;
  payment: PaymentObject;
}

export class CreateRefundUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: ICreateRefundInput): Promise<ICreateRefundOutput> {
    return this.unitOfWork.execute((repos) => this.executeInTransaction(input, repos));
  }

  async executeInTransaction(
    input: ICreateRefundInput,
    repos: ITransactedRepositories,
  ): Promise<ICreateRefundOutput> {
    const payment = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
      input.paymentId,
      input.storeId,
    );

    if (!payment) {
      throw new PaymentNotFoundError(input.paymentId);
    }

    assertCallerCanMutateEnvironment(
      payment.environment,
      input.callerEnvironment ?? Environment.TEST,
    );

    // A refund is money leaving the store, so it answers to the same enablement
    // as money entering it. The environment that decides is the payment's, not
    // the request's -- for the gate exactly as for the ledger below, because
    // what is being returned is the money that came in through that door.
    if (!input.operatorInitiated) {
      await assertLiveEnvironmentEnabledById(repos, input.storeId, payment.environment);
    }

    // Com a Disputa aberta ou em analise o valor esta retido para o emissor, e
    // depois de perdida o emissor ja o levou: estornar devolveria o mesmo
    // dinheiro duas vezes. Ganha, o pagamento volta a ser da loja
    // (docs/adr/0015). A trava do pagamento serializa isto com a abertura.
    const dispute = await repos.disputeRepository.findByPaymentId(payment.id);
    if (dispute && (dispute.isActive() || dispute.status === DISPUTE_STATUS.LOST)) {
      throw new RefundBlockedByDisputeError(payment.id, dispute.status);
    }

    if (!payment.isConfirmed() && !payment.isReleased()) {
      throw new InvalidRefundAmountError('Can only refund confirmed or released payments');
    }

    const remainingRefundable = payment.amount - payment.totalRefunded;

    if (input.amount <= 0) {
      throw new InvalidRefundAmountError('Refund amount must be positive');
    }

    if (input.amount > remainingRefundable) {
      throw new InvalidRefundAmountError(
        `Refund amount exceeds remaining refundable amount (${remainingRefundable} cents)`,
      );
    }

    // O estorno devolve dinheiro ao ledger de onde ele saiu: quem manda e o
    // ambiente do pagamento, nao o da request.
    const account = await repos.accountRepository.findByStoreIdAndEnvironmentForUpdate(
      input.storeId,
      payment.environment,
    );
    if (!account) {
      throw new AccountNotFoundError(input.storeId);
    }

    const processedRefunds = (await repos.refundRepository.findByPaymentId(payment.id)).filter(
      (existing) => existing.isProcessed(),
    );
    const feeAlreadyRefunded = processedRefunds.reduce(
      (total, existing) => total + existing.feeRefunded,
      0,
    );
    const feeRefunded = refundFeeShare({
      paymentAmount: payment.amount,
      paymentFee: payment.fee,
      alreadyRefunded: payment.totalRefunded,
      feeAlreadyRefunded,
      refundAmount: input.amount,
    });
    const balanceDeduction = input.amount - feeRefunded;

    const refund = Refund.create({
      paymentId: payment.id,
      amount: input.amount,
      feeRefunded,
      reason: input.reason,
    });
    refund.process();

    if (payment.isConfirmed()) {
      account.deductFromPending(balanceDeduction);
    } else {
      account.deductFromAvailable(balanceDeduction);
    }

    payment.addRefund(input.amount);

    await repos.refundRepository.save(refund);
    await repos.accountRepository.update(account);
    await repos.paymentRepository.update(payment);

    const transaction = Transaction.create({
      accountId: account.id,
      type: TransactionType.REFUND_DEDUCTED,
      amount: input.amount,
      fee: feeRefunded,
      netAmount: balanceDeduction,
      balanceAfter: account.totalBalance,
      referenceType: 'REFUND',
      referenceId: refund.id,
      description: `Estorno parcial (#${refund.id.split('-')[0]})`,
    });
    await repos.transactionRepository.save(transaction);

    const outboxEvent = OutboxEvent.create({
      aggregateType: 'Payment',
      aggregateId: payment.id,
      eventType: 'payment.refunded',
      requestId: input.requestId,
      storeId: payment.storeId,
      environment: payment.environment,
      payload: (await paymentEventPayload(
        repos.paymentRepository,
        payment.toObject(),
      )) as unknown as Record<string, unknown>,
    });
    await repos.outboxWriter.save(outboxEvent);

    return {
      refund: refund.toObject(),
      payment: payment.toObject(),
    };
  }
}

/**
 * A parte da taxa que este estorno devolve.
 *
 * Arredondar cada estorno sozinho faz a soma escorregar: dois estornos de 50
 * num pagamento de 100 com taxa 17 devolviam 9 + 9 = 18, mais que a taxa, e o
 * centavo que sobrava ficava preso em `pending` ou saia do pagamento vizinho.
 * A conta e feita sobre o acumulado: a taxa devolvida ate aqui depois deste
 * estorno e a fracao da taxa proporcional ao valor estornado ate aqui, menos o
 * que os estornos anteriores ja devolveram (somado das linhas, e nao
 * recalculado, porque linha antiga seguiu a regra antiga).
 *
 * Dois limites seguram o invariante do ledger em qualquer arredondamento: a
 * taxa que falta devolver fica entre zero e o valor que falta estornar. Por
 * isso o estorno que zera o pagamento devolve exatamente o resto da taxa, e a
 * liquidacao (`fee - taxa estornada`) nunca fica negativa.
 */
export function refundFeeShare(input: {
  paymentAmount: number;
  paymentFee: number;
  alreadyRefunded: number;
  feeAlreadyRefunded: number;
  refundAmount: number;
}): number {
  const refundedAfter = input.alreadyRefunded + input.refundAmount;
  const amountLeftAfter = input.paymentAmount - refundedAfter;
  const feeLeft = Math.max(0, input.paymentFee - input.feeAlreadyRefunded);

  const cumulativeTarget =
    amountLeftAfter === 0
      ? input.paymentFee
      : Math.round((input.paymentFee * refundedAfter) / input.paymentAmount);

  const lower = Math.max(0, feeLeft - amountLeftAfter);
  const upper = Math.min(input.refundAmount, feeLeft);

  return Math.min(upper, Math.max(lower, cumulativeTarget - input.feeAlreadyRefunded));
}
