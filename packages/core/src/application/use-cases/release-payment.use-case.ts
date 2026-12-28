import { PaymentObject } from '../../domain/entities/payment.entity';
import { AccountObject } from '../../domain/entities/account.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { PaymentNotConfirmedError } from '../../domain/errors/payment-not-confirmed.error';
import { releaseAmounts } from '../../domain/policies/release-amount.policy';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { assertLiveSimulationAllowed } from '../services/live-environment-guard';
import { Environment } from '../../domain/value-objects/environment.vo';
import { paymentEventPayload } from '../services/payment-attempt-context.service';

/**
 * Input DTO for ReleasePaymentUseCase.
 */
export interface IReleasePaymentInput {
  /** Environment of the caller (API key). Must match the payment's. */
  callerEnvironment?: Environment;
  storeId?: string;
  paymentId: string;
  requestId?: string;
  /**
   * Set by the settlement job, never by a request. Releasing LIVE money that
   * was already confirmed is the clock moving `pending` to `available`;
   * gating it on enablement would strand that money in `pending` forever when
   * the desk suspends a store.
   */
  systemInitiated?: boolean;
}

/**
 * Output DTO for ReleasePaymentUseCase.
 */
export interface IReleasePaymentOutput {
  payment: PaymentObject;
  account: AccountObject;
  alreadyReleased: boolean;
}

/**
 * Use Case: Release Payment
 *
 * This use case handles releasing funds from a confirmed payment.
 * Called by:
 * - Settlement job (scheduled)
 *
 * Business rules:
 * - Payment must exist
 * - Payment must be in CONFIRMED status
 * - Account must exist for the store
 * - Funds move from pending to available balance
 * - Outbox event is created for webhook notification
 * - Executed atomically via UnitOfWork
 */
export class ReleasePaymentUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IReleasePaymentInput): Promise<IReleasePaymentOutput> {
    return this.unitOfWork.execute(async (repos) => {
      // Find payment
      const payment = input.storeId
        ? await repos.paymentRepository.findByIdAndStoreIdForUpdate(input.paymentId, input.storeId)
        : await repos.paymentRepository.findByIdForUpdate(input.paymentId);

      if (!payment) {
        throw new PaymentNotFoundError(input.paymentId);
      }

      if (!input.systemInitiated) {
        await assertLiveSimulationAllowed(
          repos,
          payment.storeId,
          payment.environment,
          input.callerEnvironment,
        );
      }

      if (payment.isReleased()) {
        const account = await repos.accountRepository.findByStoreIdAndEnvironment(
          payment.storeId,
          payment.environment,
        );

        if (!account) {
          throw new AccountNotFoundError(payment.storeId);
        }

        return {
          payment: payment.toObject(),
          account: account.toObject(),
          alreadyReleased: true,
        };
      }

      // Validate payment is confirmed
      if (!payment.isConfirmed()) {
        throw new PaymentNotConfirmedError(input.paymentId, payment.status);
      }

      // Find account
      const account = await repos.accountRepository.findByStoreIdAndEnvironmentForUpdate(
        payment.storeId,
        payment.environment,
      );

      if (!account) {
        throw new AccountNotFoundError(payment.storeId);
      }

      const processedRefunds = (await repos.refundRepository.findByPaymentId(payment.id)).filter(
        (refund) => refund.isProcessed(),
      );
      const release = releaseAmounts({
        amount: payment.amount,
        fee: payment.fee,
        refundedAmount: processedRefunds.reduce((total, refund) => total + refund.amount, 0),
        refundedFee: processedRefunds.reduce((total, refund) => total + refund.feeRefunded, 0),
      });

      // Release the payment
      payment.release();
      await repos.paymentRepository.update(payment);

      // Move funds from pending to available
      const availableBefore = account.available;
      account.releaseFromPending(release.netAmount);
      await repos.accountRepository.update(account);

      // Create transaction record
      const balanceAfter = account.totalBalance;
      const transaction = Transaction.create({
        accountId: account.id,
        type: TransactionType.PAYMENT_RELEASED,
        amount: release.amount,
        fee: release.fee,
        netAmount: release.netAmount,
        balanceAfter,
        referenceType: 'PAYMENT',
        referenceId: payment.id,
        description: `Release of payment ${payment.id}`,
      });
      await repos.transactionRepository.save(transaction);

      // O calculo da liberacao nao muda com o saldo negativo: o liquido entra
      // no disponivel e, por isso mesmo, cobre primeiro o que faltava. O
      // extrato conta essa parte num lancamento informativo, que nao move
      // saldo de novo (docs/adr/0015).
      const compensated = Math.min(release.netAmount, Math.max(0, -availableBefore));
      if (compensated > 0) {
        await repos.transactionRepository.save(
          Transaction.create({
            accountId: account.id,
            type: TransactionType.NEGATIVE_COMPENSATED,
            amount: compensated,
            netAmount: compensated,
            balanceAfter,
            referenceType: 'PAYMENT',
            referenceId: payment.id,
            description: `Compensacao de saldo negativo (#${payment.id.split('-')[0]})`,
          }),
        );
      }

      // Create outbox event for webhook notification
      const outboxEvent = OutboxEvent.create({
        aggregateType: 'Payment',
        aggregateId: payment.id,
        eventType: 'payment.released',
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
        payment: payment.toObject(),
        account: account.toObject(),
        alreadyReleased: false,
      };
    });
  }
}
