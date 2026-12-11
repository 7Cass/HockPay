import { Payment, PaymentObject } from '../../domain/entities/payment.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { CardPaymentAlreadyDecidedError } from '../../domain/errors/card-payment-already-decided.error';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { IExpirationQueuePort } from '../ports/expiration-queue.port';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { assertLiveSimulationAllowed } from '../services/live-environment-guard';
import { Environment } from '../../domain/value-objects/environment.vo';
import {
  emitPaymentLinkEvent,
  paymentLinkIdFromMetadata,
} from '../services/payment-link-event.service';
import { paymentEventPayload } from '../services/payment-attempt-context.service';

/**
 * Input DTO for ExpirePaymentUseCase.
 */
export interface IExpirePaymentInput {
  /** Environment of the caller (API key). Must match the payment's. */
  callerEnvironment?: Environment;
  storeId?: string;
  paymentId: string;
  requestId?: string;
  strictPending?: boolean;
  /**
   * Set by the system's own paths (expiration queue and job), never by a
   * request. It skips the LIVE enablement gate, because expiring a payment the
   * store legitimately created is the clock doing its job, not the caller
   * operating in LIVE.
   */
  systemInitiated?: boolean;
}

/**
 * Output DTO for ExpirePaymentUseCase.
 */
export interface IExpirePaymentOutput {
  payment: PaymentObject;
  alreadyExpired: boolean;
}

/**
 * Use Case: Expire Payment
 *
 * This use case handles expiring a payment.
 * Called by:
 * - BullMQ expiration job (scheduled)
 * - Dev simulate endpoint (manual)
 *
 * Business rules:
 * - Payment must exist
 * - If already in terminal state, do nothing (idempotent)
 * - Cancel any pending expiration job after expiring
 * - Outbox event is created for webhook notification
 */
export class ExpirePaymentUseCase {
  constructor(
    private readonly unitOfWork: IUnitOfWork,
    private readonly expirationQueue: IExpirationQueuePort,
  ) {}

  async execute(input: IExpirePaymentInput): Promise<IExpirePaymentOutput> {
    const result = await this.unitOfWork.execute(async (repos) => {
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

        if (payment.isCard()) {
          throw new CardPaymentAlreadyDecidedError(payment.id, 'expire');
        }
      }

      // Exact repeated expirations remain idempotent for queue retries.
      if (payment.status === PaymentStatus.EXPIRED) {
        return {
          payment: payment.toObject(),
          alreadyExpired: true,
        };
      }

      if (!payment.isPending()) {
        if (input.strictPending) {
          payment.expire();
        }

        return {
          payment: {
            ...payment.toObject(),
            pixCharge: payment.pixCharge,
          },
          alreadyExpired: false,
        };
      }

      // Only expire if pending
      const paymentPayload = await expirePendingPayment(repos, payment, input.requestId);

      return {
        payment: paymentPayload,
        alreadyExpired: false,
      };
    });

    // Cancel any pending expiration job after the transaction commits.
    await this.cancelExpirationBestEffort(input.paymentId);

    return result;
  }

  private async cancelExpirationBestEffort(paymentId: string): Promise<void> {
    try {
      await this.expirationQueue.cancelExpiration(paymentId);
    } catch {
      // Queue cleanup should not roll back an already committed expiration.
    }
  }
}

/**
 * What a read does with a payment it just read without a lock: if it is
 * PENDING and overdue, it hands it to the single expiration path, in a
 * transaction with the row locked; otherwise it only returns it.
 *
 * The read never writes on its own. Under the lock the state is checked again,
 * because a confirm may have committed between the unlocked read and this one:
 * then what the database holds (CONFIRMED) wins, and nothing is written.
 */
export async function expireIfOverdue(
  unitOfWork: IUnitOfWork,
  payment: Payment,
  requestId?: string,
): Promise<PaymentObject> {
  if (!payment.hasExpired()) {
    return payment.toObject();
  }

  return unitOfWork.execute(async (repos) => {
    const locked = await repos.paymentRepository.findByIdAndStoreIdForUpdate(
      payment.id,
      payment.storeId,
    );
    if (!locked) {
      throw new PaymentNotFoundError(payment.id);
    }
    if (!locked.hasExpired()) {
      return locked.toObject();
    }
    return expirePendingPayment(repos, locked, requestId);
  });
}

/**
 * Expira um pagamento PENDING que o chamador ja travou, com tudo que a
 * expiracao carrega: a cobranca aberta, `payment.expired` e, quando esta
 * transicao e a que fecha a cobranca de um link, `payment_link.expired`.
 *
 * Fica fora do use case para a expiracao preguicosa (o confirm que encontra o
 * pagamento vencido) gravar exatamente o que o job gravaria. Expirar sem o
 * evento deixaria o job achar o pagamento ja terminal e nunca emiti-lo.
 */
export async function expirePendingPayment(
  repos: Pick<
    ITransactedRepositories,
    'paymentRepository' | 'pixChargeRepository' | 'outboxWriter' | 'paymentLinkRepository'
  >,
  payment: Payment,
  requestId?: string,
): Promise<PaymentObject> {
  let pixChargeObject = payment.pixCharge;
  let expiredTheCharge = false;
  payment.expire();
  await repos.paymentRepository.update(payment);

  if (payment.pixChargeId) {
    const pixCharge = await repos.pixChargeRepository.findByIdAndStoreIdForUpdate(
      payment.pixChargeId,
      payment.storeId,
    );
    if (pixCharge?.isOpen()) {
      pixCharge.expire();
      await repos.pixChargeRepository.update(pixCharge);
      expiredTheCharge = true;
    }
    pixChargeObject = pixCharge?.toObject() ?? payment.pixCharge;
  }

  const paymentPayload = {
    ...payment.toObject(),
    pixCharge: pixChargeObject,
  };

  // Create outbox event for webhook notification
  const outboxEvent = OutboxEvent.create({
    aggregateType: 'Payment',
    aggregateId: payment.id,
    eventType: 'payment.expired',
    requestId,
    storeId: payment.storeId,
    environment: payment.environment,
    payload: (await paymentEventPayload(
      repos.paymentRepository,
      paymentPayload,
    )) as unknown as Record<string, unknown>,
  });
  await repos.outboxWriter.save(outboxEvent);

  // Varias tentativas dividem a mesma PixCharge, mas so uma consegue
  // expira-la: emitir preso a essa transicao evita um payment_link.expired
  // por tentativa morta do mesmo link.
  const paymentLinkId = expiredTheCharge ? paymentLinkIdFromMetadata(payment.metadata) : null;
  if (paymentLinkId) {
    await emitPaymentLinkEvent(repos, {
      eventType: 'payment_link.expired',
      paymentLinkId,
      storeId: payment.storeId,
      requestId,
    });
  }

  return paymentPayload;
}
