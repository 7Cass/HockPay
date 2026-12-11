import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Inject, Injectable, Logger, OnApplicationBootstrap, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ProcessWebhookUseCase,
  IProcessWebhookInput,
  IOutboxRepository,
  IWebhookLogRepository,
  WebhookJobData,
} from '@hockpay/core';
import { createWorkerRequestId } from '../../common/request-id';
import {
  buildDeadLetterJobData,
  buildDeadLetterJobId,
  isFinalBullMqFailure,
  WorkerDeadLetterJobData,
} from '../../common/dead-letter-job';

const WEBHOOK_DELIVERY_QUEUE = 'webhook-delivery';
const WEBHOOK_DEAD_LETTER_QUEUE = 'webhook-dead-letter';
const DEFAULT_WEBHOOK_DELIVERY_CONCURRENCY = 5;

/**
 * Quantas entregas correm em paralelo neste worker.
 *
 * Era o default 1 do BullMQ, por omissao e nao por decisao: uma entrega de cada
 * vez em todo o processo. Com o timeout de 30s, um unico destino pendurado
 * segurava a fila inteira. O breaker corta o caso patologico; a concorrencia
 * explicita tira o gargalo do caminho comum.
 */
export function webhookDeliveryConcurrency(raw: string | undefined): number {
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_WEBHOOK_DELIVERY_CONCURRENCY;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    new Logger('WebhookProcessor').warn(
      `WEBHOOK_DELIVERY_CONCURRENCY="${raw}" is not a positive integer; falling back to ${DEFAULT_WEBHOOK_DELIVERY_CONCURRENCY}.`,
    );
    return DEFAULT_WEBHOOK_DELIVERY_CONCURRENCY;
  }

  return parsed;
}

/**
 * BullMQ processor for webhook delivery jobs.
 */
@Injectable()
@Processor(WEBHOOK_DELIVERY_QUEUE, { concurrency: DEFAULT_WEBHOOK_DELIVERY_CONCURRENCY })
export class WebhookProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(WebhookProcessor.name);

  constructor(
    private readonly processWebhookUseCase: ProcessWebhookUseCase,
    @Inject('IOutboxRepository')
    private readonly outboxRepository: IOutboxRepository,
    @Inject('IWebhookLogRepository')
    private readonly webhookLogRepository: IWebhookLogRepository,
    @InjectQueue(WEBHOOK_DEAD_LETTER_QUEUE)
    private readonly deadLetterQueue: Queue<WorkerDeadLetterJobData>,
    @Optional()
    private readonly configService?: ConfigService,
  ) {
    super();
  }

  /**
   * A concorrencia nao pode vir no decorator: ele e avaliado no import da
   * classe, antes de o ConfigModule copiar `apps/worker/.env` para o
   * `process.env`, e o valor do arquivo era ignorado em silencio. Aqui o Worker
   * ja existe (o BullExplorer o cria no onModuleInit) e o setter do BullMQ vale
   * para o loop em andamento.
   */
  onApplicationBootstrap(): void {
    const concurrency = webhookDeliveryConcurrency(
      this.configService?.get<string>('WEBHOOK_DELIVERY_CONCURRENCY') ??
        process.env.WEBHOOK_DELIVERY_CONCURRENCY,
    );
    this.worker.concurrency = concurrency;
    this.logger.log(`Webhook delivery concurrency=${concurrency}`);
  }

  async process(job: Job<WebhookJobData>): Promise<void> {
    const requestId = job.data.requestId ?? createWorkerRequestId('webhook-delivery', job.id);
    this.logger.debug(
      `Processing webhook job requestId=${requestId} jobId=${job.id} outboxEventId=${job.data.eventId}`,
    );

    const input: IProcessWebhookInput = {
      eventId: job.data.eventId,
      requestId,
    };

    const result = await this.processWebhookUseCase.execute(input);
    // Um evento vira uma entrega por destino: o id da entrega e o do webhook
    // log (o X-Hockpay-Webhook-Id que o lojista ve), nao o do outbox.
    const deliveryIds = result.deliveryIds.join(',') || 'none';

    if (!result.delivered) {
      this.logger.warn(
        `Webhook delivery failed requestId=${requestId} jobId=${job.id} outboxEventId=${job.data.eventId} deliveryIds=${deliveryIds} aggregateType=${result.event.aggregateType} aggregateId=${result.event.aggregateId}: ${result.error}`,
      );

      throw new Error(result.error ?? 'Webhook delivery failed');
    }

    this.logger.debug(
      `Webhook job completed requestId=${requestId} jobId=${job.id} outboxEventId=${job.data.eventId} deliveryIds=${deliveryIds} aggregateType=${result.event.aggregateType} aggregateId=${result.event.aggregateId}`,
    );
  }

  /**
   * Listener de evento: ninguem espera a promise, entao uma rejeicao aqui vira
   * unhandled rejection e derruba o processo junto com as entregas em voo. Cada
   * passo tem o proprio try/catch para que falhar no banco nao impeca a DLQ, e
   * vice-versa.
   */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<WebhookJobData> | undefined, error: Error): Promise<void> {
    if (!job || !isFinalBullMqFailure(job)) {
      return;
    }

    const deadLetterJob = buildDeadLetterJobData(WEBHOOK_DELIVERY_QUEUE, job, error);

    try {
      const failedConfigIds = await this.markCanonicalFinalFailure(job, deadLetterJob.failedReason);
      if (failedConfigIds.length > 0) {
        deadLetterJob.configIds = failedConfigIds;
        if (failedConfigIds.length === 1) {
          deadLetterJob.configId = failedConfigIds[0];
        }
      }
    } catch (markError) {
      // Sem configIds a DLQ ainda guarda o evento; o requeue cai no reset de
      // todos os destinos nao entregues daquele evento.
      this.logger.error(
        `Failed to record final webhook failure jobId=${job.id} outboxEventId=${deadLetterJob.outboxEventId ?? 'unknown'}: ${errorMessage(markError)}`,
      );
    }

    try {
      await this.deadLetterQueue.add('dead-letter', deadLetterJob, {
        jobId: buildDeadLetterJobId(WEBHOOK_DELIVERY_QUEUE, job),
      });
    } catch (dlqError) {
      this.logger.error(
        `Failed to move webhook job to DLQ jobId=${job.id} outboxEventId=${deadLetterJob.outboxEventId ?? 'unknown'}: ${errorMessage(dlqError)}`,
      );
      return;
    }

    this.logger.error(
      `Webhook job moved to DLQ requestId=${deadLetterJob.requestId ?? 'unknown'} jobId=${job.id} outboxEventId=${deadLetterJob.outboxEventId ?? 'unknown'} attemptsMade=${job.attemptsMade}: ${deadLetterJob.failedReason}`,
    );
  }

  private async markCanonicalFinalFailure(
    job: Job<WebhookJobData>,
    error: string,
  ): Promise<string[]> {
    const eventId = job.data.eventId;
    const deliveries = await this.webhookLogRepository.findByOutboxEventId(eventId);
    const failedConfigIds = deliveries
      .filter((delivery) => !delivery.isDelivered())
      .map((delivery) => delivery.configId);

    await this.webhookLogRepository.markOutboxDeliveriesFinalFailure(
      eventId,
      error,
      job.attemptsMade,
    );

    const event = await this.outboxRepository.findById(eventId);
    if (!event || event.isProcessed()) {
      return failedConfigIds;
    }

    event.markAsTerminalFailed(error);
    await this.outboxRepository.update(event);
    return failedConfigIds;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
