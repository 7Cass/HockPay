import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { PaymentLinkListItem, PaymentLinkStatus } from '../../domain/entities/payment-link.entity';
import { PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { IPaymentLinkRepository } from '../../domain/repositories/payment-link.repository.interface';
import { assertLiveSimulationAllowed } from '../services/live-environment-guard';
import type { Store } from '../../domain/entities/store.entity';
import { FeePolicy } from '../services/fee-policy.service';
import { forkLineItemSnapshot } from '../../domain/entities/line-item.entity';
import { PaymentAttemptView } from '../../domain/read-models/payment-attempt';
import { enrichPaymentAttempt } from '../services/payment-attempt-context.service';
import { PaymentLinkNotFoundError } from '../../domain/errors/payment-link-not-found.error';
import { PaymentLinkUnavailableError } from '../../domain/errors/payment-link-unavailable.error';
import { emitPaymentLinkEvent } from '../services/payment-link-event.service';

const LINK_EXPIRED = Symbol('payment-link-expired');

export interface IFailPaymentLinkInput {
  publicToken: string;
  requestId?: string;
  environment: Environment;
  reason?: string;
}

export interface IFailPaymentLinkOutput {
  payment: PaymentAttemptView;
}

export class FailPaymentLinkUseCase {
  constructor(
    private readonly paymentLinkRepository: IPaymentLinkRepository,
    private readonly unitOfWork: IUnitOfWork,
    private readonly feePolicy: FeePolicy,
  ) {}

  async execute(input: IFailPaymentLinkInput): Promise<IFailPaymentLinkOutput> {
    // A cobranca vencida e expirada aqui e a recusa so sobe depois do commit:
    // lancar de dentro do UnitOfWork desfazia a expiracao junto com o resto.
    const outcome = await this.unitOfWork.execute(async (repos) => {
      const item = await repos.paymentLinkRepository.findPublicByTokenForUpdate(input.publicToken);
      if (!item) throw new PaymentLinkNotFoundError(input.publicToken);

      await this.ensureSimulationAllowed(repos, item.storeId, input.environment, item.environment);
      this.ensureFailable(item.status, item.pixCharge.status);

      const pixCharge = await repos.pixChargeRepository.findByIdAndStoreIdForUpdate(
        item.pixCharge.id,
        item.storeId,
      );
      if (!pixCharge) {
        throw new PaymentLinkUnavailableError('Payment link Pix charge is invalid');
      }
      if (pixCharge.hasExpired()) {
        pixCharge.expire();
        await repos.pixChargeRepository.update(pixCharge);
        await emitPaymentLinkEvent(repos, {
          eventType: 'payment_link.expired',
          paymentLinkId: item.id,
          storeId: item.storeId,
          requestId: input.requestId,
        });
        return LINK_EXPIRED;
      }
      if (!pixCharge.isOpen()) {
        throw new PaymentLinkUnavailableError('Payment link is not failable');
      }

      const store = await repos.storeRepository.findById(item.storeId);
      if (!store) throw new PaymentLinkUnavailableError('Payment link store is invalid');

      const payment = this.createAttempt(input, item, pixCharge.toObject(), store);

      payment.fail(input.reason ?? 'Payment link simulated failure');
      await repos.paymentRepository.save(payment);
      if (payment.items.length > 0) {
        await repos.paymentRepository.saveItems(payment.id, payment.items);
      }
      const relatedAttempts = await repos.paymentRepository.findByPixChargeIdAndStoreId(
        item.pixCharge.id,
        item.storeId,
      );
      const paymentPayload = enrichPaymentAttempt(
        payment.toObject(),
        relatedAttempts.map((attempt) => attempt.toObject()),
      );

      const outboxEvent = OutboxEvent.create({
        aggregateType: 'Payment',
        aggregateId: payment.id,
        eventType: 'payment.failed',
        requestId: input.requestId,
        storeId: payment.storeId,
        environment: payment.environment,
        payload: paymentPayload as unknown as Record<string, unknown>,
      });
      await repos.outboxWriter.save(outboxEvent);

      return {
        payment: paymentPayload,
      };
    });

    if (outcome === LINK_EXPIRED) {
      throw new PaymentLinkUnavailableError('Payment link has expired');
    }

    return outcome;
  }

  private createAttempt(
    input: IFailPaymentLinkInput,
    item: PaymentLinkListItem,
    pixCharge: PaymentLinkListItem['pixCharge'],
    store: Pick<Store, 'termsFor'>,
  ): Payment {
    // O link so aceita Pix, entao e sempre a linha do Pix.
    const terms = store.termsFor(PaymentMethod.PIX);
    const feeResult = this.feePolicy.calculate({
      amountInCents: item.amount,
      paymentMethod: PaymentMethod.PIX,
      terms,
    });
    const paymentExpiresAt = pixCharge.expiresAt ?? new Date(Date.now() + 30 * 60 * 1000);

    return Payment.create({
      storeId: item.storeId,
      pixChargeId: pixCharge.id,
      amount: item.amount,
      fee: feeResult.feeInCents,
      netAmount: feeResult.netAmountInCents,
      releaseDays: terms.releaseDays,
      currency: item.currency,
      description: item.description ?? item.title ?? undefined,
      environment: item.environment ?? input.environment,
      paymentMethod: PaymentMethod.PIX,
      pixCharge,
      // Tentativa falha carrega a mesma cesta da tentativa que deu certo:
      // o dashboard mostra o que o comprador tentou levar.
      items: item.items.map(forkLineItemSnapshot),
      expiresAt: paymentExpiresAt,
      metadata: {
        origin: 'payment_link',
        paymentLinkId: item.id,
        internalReference: item.internalReference ?? undefined,
      },
    });
  }

  /**
   * The request environment and the link's must match, and LIVE additionally
   * requires the desk to have opened it for this store.
   */
  private async ensureSimulationAllowed(
    repos: ITransactedRepositories,
    storeId: string,
    requestEnvironment: Environment,
    linkEnvironment: Environment,
  ): Promise<void> {
    await assertLiveSimulationAllowed(repos, storeId, linkEnvironment, requestEnvironment);
  }

  private ensureFailable(linkStatus: PaymentLinkStatus, pixChargeStatus: PixChargeStatus): void {
    if (
      (linkStatus !== 'ACTIVE' && linkStatus !== 'OPENED') ||
      pixChargeStatus !== PixChargeStatus.OPEN
    ) {
      throw new PaymentLinkUnavailableError('Payment link is not failable');
    }
  }
}
