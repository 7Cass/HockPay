import {
  OutboxEvent,
  OutboxEventObject,
  OutboxEventStatus,
} from '../../domain/entities/outbox-event.entity';
import { WebhookConfig } from '../../domain/entities/webhook-config.entity';
import { WebhookLog } from '../../domain/entities/webhook-log.entity';
import { eventEnvironment } from '../services/event-environment';
import { IOutboxRepository } from '../../domain/repositories/outbox.repository.interface';
import { IWebhookConfigRepository } from '../../domain/repositories/webhook-config.repository.interface';
import { IWebhookLogRepository } from '../../domain/repositories/webhook-log.repository.interface';
import { IWebhookSenderPort, WebhookResponse } from '../ports/webhook-sender.port';
import { IHmacSignerPort } from '../ports/hmac-signer.port';
import { IEncryptionPort } from '../ports/encryption.port';
import { IWebhookCircuitBreakerPort } from '../ports/webhook-circuit-breaker.port';
import {
  buildWebhookEventPayload,
  WebhookEventPayload,
} from '../services/webhook-payload-builder.service';

type OperationalLogger = {
  debug(message: string): void;
  warn(message: string): void;
};

/**
 * Input DTO for ProcessWebhookUseCase.
 */
export interface IProcessWebhookInput {
  eventId: string;
  requestId?: string;
}

/**
 * Output DTO for ProcessWebhookUseCase.
 */
export interface IProcessWebhookOutput {
  event: OutboxEventObject;
  delivered: boolean;
  error?: string;
  /**
   * Id of the webhook log (the delivery, sent as `X-Hockpay-Webhook-Id`) of each
   * destination this run went through, in config order. Empty when no
   * destination was reached. Not the outbox event id: one event fans out to
   * one delivery per destination.
   */
  deliveryIds: string[];
}

/**
 * Outcome of one destination. `deliveryId` is missing only when the run broke
 * before the delivery log existed (an unexpected error reading it).
 */
interface DeliveryResult {
  success: boolean;
  error?: string;
  deliveryId?: string;
}

/**
 * Use Case: Process Webhook
 *
 * This use case handles processing and sending webhook notifications.
 * Called by:
 * - Webhook processor (BullMQ)
 * - Outbox processor (cron)
 *
 * Business rules:
 * - Event must exist and be pending
 * - Find active webhook configs for the store/event
 * - Sign payload with HMAC-SHA256
 * - Send to all configured webhooks
 * - Log delivery attempts
 * - Handle retries with exponential backoff
 */
export class ProcessWebhookUseCase {
  constructor(
    private readonly outboxRepository: IOutboxRepository,
    private readonly webhookConfigRepository: IWebhookConfigRepository,
    private readonly webhookLogRepository: IWebhookLogRepository,
    private readonly webhookSender: IWebhookSenderPort,
    private readonly hmacSigner: IHmacSignerPort,
    private readonly encryption: IEncryptionPort,
    private readonly logger?: OperationalLogger,
    private readonly circuitBreaker?: IWebhookCircuitBreakerPort,
  ) {}

  async execute(input: IProcessWebhookInput): Promise<IProcessWebhookOutput> {
    // Find event
    const event = await this.outboxRepository.findById(input.eventId);

    if (!event) {
      return {
        event: {
          id: input.eventId,
          aggregateType: '',
          aggregateId: '',
          eventType: '',
          version: 1,
          payload: {},
          status: OutboxEventStatus.FAILED,
          retryCount: 0,
          maxRetries: 5,
          createdAt: new Date(),
        },
        delivered: false,
        error: 'Event not found',
        deliveryIds: [],
      };
    }

    // Skip if already processed
    if (event.isProcessed()) {
      return {
        event: event.toObject(),
        delivered: true,
        deliveryIds: [],
      };
    }

    const payload = event.payload;
    const storeId = typeof payload.storeId === 'string' ? payload.storeId : undefined;

    if (!storeId) {
      event.markAsProcessed();
      await this.outboxRepository.update(event);
      return {
        event: event.toObject(),
        delivered: true,
        deliveryIds: [],
      };
    }

    // Sem ambiente nao ha destino certo: TEST por default mandaria evento LIVE
    // para a URL de teste (ou o contrario), e marcar processado sumiria com
    // ele em silencio. O evento fica sem entrega e volta com erro: o BullMQ
    // tenta de novo, esgota, e ele aparece na DLQ para alguem olhar.
    const environment = eventEnvironment(payload);
    if (!environment) {
      const error = `Outbox event ${event.id} has no valid environment in its payload; refusing to deliver`;
      this.logger?.warn(error);
      return {
        event: event.toObject(),
        delivered: false,
        error,
        deliveryIds: [],
      };
    }

    // Find active webhook configs of the event's own environment
    const configs = await this.webhookConfigRepository.findActiveForEvent(
      storeId,
      environment,
      event.eventType,
    );

    if (configs.length === 0) {
      event.markAsProcessed();
      await this.outboxRepository.update(event);
      return {
        event: event.toObject(),
        delivered: true,
        deliveryIds: [],
      };
    }

    // Destinos com o circuito aberto param aqui, antes de qualquer socket.
    // Segurar o evento (sem marcar processado) faz o BullMQ tentar de novo mais
    // tarde, quando a janela do breaker ja tiver passado.
    const { attemptable, open } = await this.partitionByCircuit(configs);
    const openIds = open.map((config) => config.id).join(', ');

    if (attemptable.length === 0) {
      this.logger?.warn(
        `Skipping webhook delivery outboxEventId=${event.id}: all destinations are circuit-open (${openIds})`,
      );
      return {
        event: event.toObject(),
        delivered: false,
        error: `Webhook destinations are circuit-open: ${openIds}`,
        deliveryIds: [],
      };
    }

    const results = await Promise.all(
      attemptable.map((config) =>
        this.sendWebhookSafely(event, config, event.requestId ?? input.requestId),
      ),
    );
    // Um destino aberto nao conta como entregue: o evento precisa sobreviver
    // para ser reentregue quando o circuito fechar.
    const allSucceeded = results.every((result) => result.success) && open.length === 0;
    const lastError =
      [...results].reverse().find((result) => !result.success)?.error ??
      (open.length > 0 ? `Webhook destinations are circuit-open: ${openIds}` : undefined);

    if (allSucceeded) {
      event.markAsProcessed();
      await this.outboxRepository.update(event);
    }

    return {
      event: event.toObject(),
      delivered: allSucceeded,
      error: lastError,
      deliveryIds: results
        .map((result) => result.deliveryId)
        .filter((deliveryId): deliveryId is string => deliveryId !== undefined),
    };
  }

  private async partitionByCircuit(
    configs: WebhookConfig[],
  ): Promise<{ attemptable: WebhookConfig[]; open: WebhookConfig[] }> {
    if (!this.circuitBreaker) {
      return { attemptable: configs, open: [] };
    }

    const attemptable: WebhookConfig[] = [];
    const open: WebhookConfig[] = [];

    for (const config of configs) {
      if (await this.circuitBreaker.shouldAttempt(config.id)) {
        attemptable.push(config);
      } else {
        open.push(config);
      }
    }

    return { attemptable, open };
  }

  /**
   * Send webhook to a single config.
   */
  private async sendWebhookSafely(
    event: OutboxEvent,
    config: WebhookConfig,
    requestId?: string,
  ): Promise<DeliveryResult> {
    try {
      return await this.sendWebhook(event, config, requestId);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async sendWebhook(
    event: OutboxEvent,
    config: WebhookConfig,
    requestId?: string,
  ): Promise<DeliveryResult> {
    // Segundos unix, como no retry manual e no teste de webhook: o lojista
    // valida a janela de replay com uma unidade so.
    const timestamp = Math.floor(Date.now() / 1000);
    const aggregatePayload = event.payload;
    const aggregateId =
      typeof aggregatePayload.id === 'string' ? aggregatePayload.id : event.aggregateId;
    const paymentId = event.aggregateType === 'Payment' ? aggregateId : undefined;

    // Build webhook envelope payload (Stripe-like format)
    const webhookPayload: WebhookEventPayload = buildWebhookEventPayload(
      event.id,
      event.eventType,
      event.version,
      event.createdAt,
      aggregatePayload,
    );

    const log = WebhookLog.create({
      configId: config.id,
      paymentId,
      aggregateType: event.aggregateType,
      aggregateId,
      outboxEventId: event.id,
      requestId,
      eventType: event.eventType,
      payload: webhookPayload as unknown as Record<string, unknown>,
    });
    const existingLog = await this.webhookLogRepository.findByConfigAndOutboxEvent(
      config.id,
      event.id,
    );
    const deliveryLog = existingLog ?? log;

    if (deliveryLog.isDelivered()) {
      this.logger?.debug(
        `Skipping already delivered webhook requestId=${requestId ?? 'unknown'} outboxEventId=${event.id} paymentId=${paymentId ?? 'unknown'} webhookConfigId=${config.id} deliveryId=${deliveryLog.id}`,
      );
      return { success: true, deliveryId: deliveryLog.id };
    }

    deliveryLog.beginAttempt(requestId);
    const webhookId = deliveryLog.id;
    const deliveryPayload = deliveryLog.payload as unknown as WebhookEventPayload;

    this.logger?.debug(
      `Sending webhook requestId=${requestId ?? 'unknown'} outboxEventId=${event.id} paymentId=${paymentId ?? 'unknown'} webhookConfigId=${config.id} deliveryId=${webhookId}`,
    );

    let response: WebhookResponse;
    try {
      const plainSecret = this.encryption.decrypt(config.secret);
      const signature = this.hmacSigner.sign(
        plainSecret,
        deliveryPayload as unknown as Record<string, unknown>,
        timestamp,
      );
      const headers = {
        'Content-Type': 'application/json',
        'X-Hockpay-Signature': signature,
        'X-Hockpay-Timestamp': String(timestamp),
        'X-Hockpay-Webhook-Id': webhookId,
        ...(requestId ? { 'X-Request-ID': requestId } : {}),
        'User-Agent': 'Hockpay-Webhook/1.0',
      };

      deliveryLog.setRequestHeaders(headers);
      try {
        response = await this.webhookSender.send(
          config.url,
          deliveryPayload as unknown as Record<string, unknown>,
          headers,
        );
      } catch (error) {
        // Excecao do sender e o socket morrendo por baixo dele: conta como falha
        // de transporte, que e exatamente o caso que o breaker existe para
        // cortar. Erro nosso (decrypt, assinatura) nao diz nada do destino.
        await this.recordBreaker(config.id, 'failure');
        throw error;
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      deliveryLog.recordFailure(0, errorMessage);
      await this.webhookLogRepository.upsertDelivery(deliveryLog);
      this.logger?.warn(
        `Webhook delivery failed requestId=${requestId ?? 'unknown'} outboxEventId=${event.id} paymentId=${paymentId ?? 'unknown'} webhookConfigId=${config.id} deliveryId=${webhookId} error=${errorMessage}`,
      );
      return { success: false, error: errorMessage, deliveryId: webhookId };
    }

    // O resultado e gravado antes de mexer no breaker: se o lojista ja recebeu,
    // o `DELIVERED` precisa existir mesmo que o Redis do breaker esteja fora --
    // senao o retry reenvia e o lojista recebe duplicata.
    if (response.success) {
      deliveryLog.recordSuccess(response.statusCode, response.body);
      await this.webhookLogRepository.upsertDelivery(deliveryLog);
      await this.recordBreaker(config.id, 'success');
      this.logger?.debug(
        `Webhook delivered requestId=${requestId ?? 'unknown'} outboxEventId=${event.id} paymentId=${paymentId ?? 'unknown'} webhookConfigId=${config.id} deliveryId=${webhookId}`,
      );
      return { success: true, deliveryId: webhookId };
    }

    deliveryLog.recordFailure(response.statusCode, response.body);
    await this.webhookLogRepository.upsertDelivery(deliveryLog);
    // So `transport` conta: um 4xx e a aplicacao do lojista respondendo, e
    // um `blocked` nem chegou a abrir socket. Nenhum dos dois trava a fila.
    if (response.failureKind === 'transport') {
      await this.recordBreaker(config.id, 'failure');
    }
    this.logger?.warn(
      `Webhook delivery rejected requestId=${requestId ?? 'unknown'} outboxEventId=${event.id} paymentId=${paymentId ?? 'unknown'} webhookConfigId=${config.id} deliveryId=${webhookId} statusCode=${response.statusCode}`,
    );
    return { success: false, error: `HTTP ${response.statusCode}`, deliveryId: webhookId };
  }

  /**
   * O breaker e protecao, nao pre-requisito: falha ao gravar o estado dele so
   * vira log, nunca muda o resultado de uma entrega.
   */
  private async recordBreaker(configId: string, outcome: 'success' | 'failure'): Promise<void> {
    if (!this.circuitBreaker) return;
    try {
      if (outcome === 'success') {
        await this.circuitBreaker.recordSuccess(configId);
      } else {
        await this.circuitBreaker.recordTransportFailure(configId);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger?.warn(
        `Webhook circuit breaker update failed webhookConfigId=${configId} outcome=${outcome} error=${errorMessage}`,
      );
    }
  }
}
