import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { IWebhookQueuePort, WebhookJobData } from '@hockpay/core';

/**
 * BullMQ-based implementation of IWebhookQueuePort.
 *
 * Uses the shared BullMQ connection configured in QueueModule.
 */
@Injectable()
export class WebhookQueue implements IWebhookQueuePort, OnModuleDestroy {
  private static readonly QUEUE_NAME = 'webhook-delivery';

  constructor(
    @InjectQueue(WebhookQueue.QUEUE_NAME)
    private readonly queue: Queue<WebhookJobData>,
  ) {}

  async onModuleDestroy() {
    if (this.queue) {
      await this.queue.close();
    }
  }

  async enqueue(eventId: string, delay?: number, requestId?: string): Promise<void> {
    if (!this.queue) {
      throw new Error('Queue not initialized');
    }

    const jobId = `webhook-${eventId}`;

    // O job falho fica retido por 7 dias com o mesmo id deterministico, e o
    // BullMQ descarta em silencio um `add` com id existente. Se o dispatcher
    // reclamou o evento (o outbox diz que ainda falta entregar) e o job esta em
    // `failed`, ele e reativado do zero em vez de virar um add que nao roda.
    const existing = await this.queue.getJob(jobId);
    if (existing && (await existing.isFailed())) {
      await existing.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true });
      return;
    }

    await this.queue.add(
      'deliver',
      { eventId, attempt: 1, requestId },
      {
        delay: delay ?? 0,
        jobId,
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 60000, // Starts at 1min, then 2m, 4m, 8m
        },
      },
    );
  }
}
