import { PaymentObject } from '../../domain/entities/payment.entity';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { CardPaymentAlreadyDecidedError } from '../../domain/errors/card-payment-already-decided.error';
import { PaymentExpiredError } from '../../domain/errors/payment-expired.error';
import { PixChargeNotOpenError } from '../../domain/errors/pix-charge-not-open.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { assertLiveSimulationAllowed } from '../services/live-environment-guard';
import { Environment } from '../../domain/value-objects/environment.vo';
import { settleConfirmedPayment } from './settle-confirmed-payment';
import { expirePendingPayment } from './expire-payment.use-case';

/**
 * Input DTO for ConfirmPaymentUseCase.
 */
export interface IConfirmPaymentInput {
  storeId: string;
  paymentId: string;
  requestId?: string;
  pixTxId?: string;
  /**
   * Environment of the caller (API key). Required, and must match the
   * payment's: this is what keeps a TEST key from confirming a LIVE payment
   * now that LIVE is no longer refused at the door.
   */
  callerEnvironment: Environment;
}

/**
 * Output DTO for ConfirmPaymentUseCase.
 */
export interface IConfirmPaymentOutput {
  payment: PaymentObject;
}

/**
 * Use Case: Confirm Payment
 *
 * This use case handles confirming a payment (simulating Pix payment).
 * Used by the dev/simulate endpoint.
 *
 * Business rules:
 * - Payment must exist and belong to the store
 * - Payment must be in PENDING status
 * - Optional Pix transaction ID can be provided
 * - Validates the Account for the store
 * - Updates the pending balance atomically
 * - Records a Transaction in the ledger
 * - Creates a Receipt for the payment (always)
 * - Outbox event is created for webhook notification
 */
export class ConfirmPaymentUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IConfirmPaymentInput): Promise<IConfirmPaymentOutput> {
    // A expiracao preguicosa grava e recusa. Lancar de dentro do UnitOfWork
    // fazia o rollback levar a expiracao junto: a API respondia PAYMENT_EXPIRED
    // e o banco continuava PENDING. A recusa volta como valor, a transacao
    // comita, e so entao o erro sobe.
    const outcome = await this.unitOfWork.execute<IConfirmPaymentOutput | ExpiredOutcome>(
      async (repos) => {
        const payment = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
          input.paymentId,
          input.storeId,
        );

        if (!payment) {
          throw new PaymentNotFoundError(input.paymentId);
        }

        await assertLiveSimulationAllowed(
          repos,
          payment.storeId,
          payment.environment,
          input.callerEnvironment,
        );

        if (payment.isCard()) {
          throw new CardPaymentAlreadyDecidedError(payment.id, 'confirm');
        }

        // Check if expired (lazy check)
        if (payment.isPending() && payment.hasExpired()) {
          await expirePendingPayment(repos, payment, input.requestId);
          return { expired: true };
        }

        const pixCharge = payment.pixChargeId
          ? await repos.pixChargeRepository.findByIdAndStoreIdForUpdate(
              payment.pixChargeId,
              input.storeId,
            )
          : null;

        if (payment.pixChargeId && !pixCharge) {
          throw new PixChargeNotOpenError(payment.pixChargeId);
        }

        if (pixCharge?.hasExpired() && payment.isPending()) {
          await expirePendingPayment(repos, payment, input.requestId);
          return { expired: true };
        }

        if (pixCharge && !pixCharge.isOpen()) {
          throw new PixChargeNotOpenError(pixCharge.id, pixCharge.status);
        }

        payment.confirm();

        const paymentPayload = await settleConfirmedPayment(repos, {
          payment,
          pixCharge,
          storeId: input.storeId,
          requestId: input.requestId,
        });

        return {
          payment: paymentPayload,
        };
      },
    );

    if ('expired' in outcome) {
      throw new PaymentExpiredError(input.paymentId);
    }

    return outcome;
  }
}

interface ExpiredOutcome {
  expired: true;
}
