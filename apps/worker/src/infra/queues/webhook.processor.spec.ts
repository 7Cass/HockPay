import { Logger } from '@nestjs/common';
import { WebhookProcessor, webhookDeliveryConcurrency } from './webhook.processor';

describe('WebhookProcessor', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('logs the outbox event id and the real delivery ids when a delivery fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const useCase = {
      execute: jest.fn().mockResolvedValue({
        event: { id: 'outbox-1', aggregateType: 'Payment', aggregateId: 'pay-1' },
        delivered: false,
        error: 'HTTP 500',
        deliveryIds: ['whlog-1', 'whlog-2'],
      }),
    };
    const processor = new WebhookProcessor(useCase as any, {} as any, {} as any, {} as any);
    const job = { id: 'job-1', data: { eventId: 'outbox-1', requestId: 'req-1' } };

    await expect(processor.process(job as any)).rejects.toThrow('HTTP 500');

    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain('outboxEventId=outbox-1');
    expect(line).toContain('deliveryIds=whlog-1,whlog-2');
    expect(line).not.toContain('deliveryId=outbox-1');
  });

  it('moves a webhook job to the DLQ on final BullMQ failure', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-16T12:00:00.000Z'));
    const useCase = { execute: jest.fn() };
    const event = {
      isProcessed: jest.fn().mockReturnValue(false),
      markAsTerminalFailed: jest.fn(),
    };
    const outboxRepository = {
      findById: jest.fn().mockResolvedValue(event),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const webhookLogRepository = {
      findByOutboxEventId: jest.fn().mockResolvedValue([
        {
          configId: 'config-1',
          isDelivered: jest.fn().mockReturnValue(false),
        },
      ]),
      markOutboxDeliveriesFinalFailure: jest.fn().mockResolvedValue(1),
    };
    const deadLetterQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const processor = new WebhookProcessor(
      useCase as any,
      outboxRepository as any,
      webhookLogRepository as any,
      deadLetterQueue as any,
    );
    const job = {
      id: 'job-1',
      name: 'deliver',
      data: { eventId: 'outbox-1', attempt: 1, requestId: 'req-1' },
      attemptsMade: 5,
      opts: { attempts: 5 },
      failedReason: 'previous failure',
    };

    await processor.onFailed(job as any, new Error('delivery failed'));

    expect(webhookLogRepository.findByOutboxEventId).toHaveBeenCalledWith('outbox-1');
    expect(webhookLogRepository.markOutboxDeliveriesFinalFailure).toHaveBeenCalledWith(
      'outbox-1',
      'delivery failed',
      5,
    );
    expect(outboxRepository.findById).toHaveBeenCalledWith('outbox-1');
    expect(event.markAsTerminalFailed).toHaveBeenCalledWith('delivery failed');
    expect(outboxRepository.update).toHaveBeenCalledWith(event);
    expect(deadLetterQueue.add).toHaveBeenCalledWith(
      'dead-letter',
      {
        originalQueue: 'webhook-delivery',
        originalJobId: 'job-1',
        originalJobName: 'deliver',
        originalJobOptions: {
          attempts: 5,
          jobId: 'job-1',
        },
        payload: { eventId: 'outbox-1', attempt: 1, requestId: 'req-1' },
        attemptsMade: 5,
        failedReason: 'delivery failed',
        requestId: 'req-1',
        outboxEventId: 'outbox-1',
        configId: 'config-1',
        configIds: ['config-1'],
        timestamp: '2026-05-16T12:00:00.000Z',
      },
      { jobId: `webhook-delivery-dlq-job-1-${Date.parse('2026-05-16T12:00:00.000Z')}` },
    );
    expect(
      webhookLogRepository.markOutboxDeliveriesFinalFailure.mock.invocationCallOrder[0],
    ).toBeLessThan(deadLetterQueue.add.mock.invocationCallOrder[0]);
  });

  it('does not move retryable webhook failures to the DLQ', async () => {
    const deadLetterQueue = { add: jest.fn() };
    const outboxRepository = {
      findById: jest.fn(),
      update: jest.fn(),
    };
    const webhookLogRepository = {
      findByOutboxEventId: jest.fn(),
      markOutboxDeliveriesFinalFailure: jest.fn(),
    };
    const processor = new WebhookProcessor(
      { execute: jest.fn() } as any,
      outboxRepository as any,
      webhookLogRepository as any,
      deadLetterQueue as any,
    );

    await processor.onFailed(
      {
        id: 'job-1',
        name: 'deliver',
        data: { eventId: 'outbox-1', attempt: 1 },
        attemptsMade: 2,
        opts: { attempts: 5 },
      } as any,
      new Error('delivery failed'),
    );

    expect(deadLetterQueue.add).not.toHaveBeenCalled();
    expect(webhookLogRepository.findByOutboxEventId).not.toHaveBeenCalled();
    expect(webhookLogRepository.markOutboxDeliveriesFinalFailure).not.toHaveBeenCalled();
    expect(outboxRepository.update).not.toHaveBeenCalled();
  });

  it('still moves the job to the DLQ when recording the final failure in the database fails', async () => {
    const outboxRepository = { findById: jest.fn(), update: jest.fn() };
    const webhookLogRepository = {
      findByOutboxEventId: jest.fn().mockRejectedValue(new Error('pool exhausted')),
      markOutboxDeliveriesFinalFailure: jest.fn(),
    };
    const deadLetterQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const processor = new WebhookProcessor(
      { execute: jest.fn() } as any,
      outboxRepository as any,
      webhookLogRepository as any,
      deadLetterQueue as any,
    );
    jest.spyOn((processor as any).logger, 'error').mockImplementation(() => undefined);

    await expect(
      processor.onFailed(
        {
          id: 'webhook-outbox-1',
          name: 'deliver',
          data: { eventId: 'outbox-1', attempt: 1 },
          attemptsMade: 5,
          opts: { attempts: 5 },
          finishedOn: 1_700_000_000_000,
        } as any,
        new Error('delivery failed'),
      ),
    ).resolves.toBeUndefined();

    expect(deadLetterQueue.add).toHaveBeenCalledWith(
      'dead-letter',
      expect.objectContaining({ outboxEventId: 'outbox-1', failedReason: 'delivery failed' }),
      { jobId: 'webhook-delivery-dlq-webhook-outbox-1-1700000000000' },
    );
  });

  it('does not reject when the DLQ add fails', async () => {
    const event = {
      isProcessed: jest.fn().mockReturnValue(false),
      markAsTerminalFailed: jest.fn(),
    };
    const outboxRepository = {
      findById: jest.fn().mockResolvedValue(event),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const webhookLogRepository = {
      findByOutboxEventId: jest.fn().mockResolvedValue([]),
      markOutboxDeliveriesFinalFailure: jest.fn().mockResolvedValue(0),
    };
    const deadLetterQueue = { add: jest.fn().mockRejectedValue(new Error('redis down')) };
    const processor = new WebhookProcessor(
      { execute: jest.fn() } as any,
      outboxRepository as any,
      webhookLogRepository as any,
      deadLetterQueue as any,
    );
    jest.spyOn((processor as any).logger, 'error').mockImplementation(() => undefined);

    await expect(
      processor.onFailed(
        {
          id: 'webhook-outbox-1',
          name: 'deliver',
          data: { eventId: 'outbox-1', attempt: 1 },
          attemptsMade: 5,
          opts: { attempts: 5 },
        } as any,
        new Error('delivery failed'),
      ),
    ).resolves.toBeUndefined();

    expect(event.markAsTerminalFailed).toHaveBeenCalledWith('delivery failed');
  });

  it('applies WEBHOOK_DELIVERY_CONCURRENCY from ConfigService once the worker exists', () => {
    const configService = { get: jest.fn().mockReturnValue('20') };
    const processor = new WebhookProcessor(
      { execute: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      configService as any,
    );
    const worker = { concurrency: 5 };
    (processor as any)._worker = worker;
    jest.spyOn((processor as any).logger, 'log').mockImplementation(() => undefined);

    processor.onApplicationBootstrap();

    expect(configService.get).toHaveBeenCalledWith('WEBHOOK_DELIVERY_CONCURRENCY');
    expect(worker.concurrency).toBe(20);
  });

  it('falls back to the default concurrency on an invalid value', () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    expect(webhookDeliveryConcurrency('abc')).toBe(5);
    expect(webhookDeliveryConcurrency(undefined)).toBe(5);
    expect(webhookDeliveryConcurrency('12')).toBe(12);
  });
});
