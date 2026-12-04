import { WebhookQueue } from './webhook.queue';

describe('WebhookQueue', () => {
  it('adds a new delivery job with the deterministic id', async () => {
    const queue = { getJob: jest.fn().mockResolvedValue(undefined), add: jest.fn() };
    const webhookQueue = new WebhookQueue(queue as any);

    await webhookQueue.enqueue('outbox-1', undefined, 'req-1');

    expect(queue.add).toHaveBeenCalledWith(
      'deliver',
      { eventId: 'outbox-1', attempt: 1, requestId: 'req-1' },
      expect.objectContaining({ jobId: 'webhook-outbox-1', attempts: 5 }),
    );
  });

  it('revives a retained failed job instead of adding a duplicate the queue would drop', async () => {
    // O BullMQ descarta `add` com jobId existente; o job falho fica 7 dias.
    const existing = {
      isFailed: jest.fn().mockResolvedValue(true),
      retry: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { getJob: jest.fn().mockResolvedValue(existing), add: jest.fn() };
    const webhookQueue = new WebhookQueue(queue as any);

    await webhookQueue.enqueue('outbox-1');

    expect(queue.getJob).toHaveBeenCalledWith('webhook-outbox-1');
    expect(existing.retry).toHaveBeenCalledWith('failed', {
      resetAttemptsMade: true,
      resetAttemptsStarted: true,
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('leaves a job that is still pending alone', async () => {
    const existing = { isFailed: jest.fn().mockResolvedValue(false), retry: jest.fn() };
    const queue = { getJob: jest.fn().mockResolvedValue(existing), add: jest.fn() };
    const webhookQueue = new WebhookQueue(queue as any);

    await webhookQueue.enqueue('outbox-1');

    expect(existing.retry).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
});
