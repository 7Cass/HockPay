import { AlertProcessor } from './alert.processor';

describe('AlertProcessor', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('moves an alert job to the DLQ on final BullMQ failure', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-05-16T12:00:00.000Z'));
    const deadLetterQueue = { add: jest.fn().mockResolvedValue(undefined) };
    const processor = new AlertProcessor({ execute: jest.fn() } as any, deadLetterQueue as any);
    const job = {
      id: 'job-1',
      name: 'deliver',
      data: { eventId: 'outbox-1' },
      attemptsMade: 5,
      opts: { attempts: 5 },
      failedReason: 'previous failure',
    };

    await processor.onFailed(job as any, new Error('alert failed'));

    expect(deadLetterQueue.add).toHaveBeenCalledWith(
      'dead-letter',
      {
        originalQueue: 'alert-delivery',
        originalJobId: 'job-1',
        originalJobName: 'deliver',
        originalJobOptions: {
          attempts: 5,
          jobId: 'job-1',
        },
        payload: { eventId: 'outbox-1' },
        attemptsMade: 5,
        failedReason: 'alert failed',
        outboxEventId: 'outbox-1',
        timestamp: '2026-05-16T12:00:00.000Z',
      },
      { jobId: `alert-delivery-dlq-job-1-${Date.parse('2026-05-16T12:00:00.000Z')}` },
    );
  });

  it('does not reject when the DLQ add fails', async () => {
    const deadLetterQueue = { add: jest.fn().mockRejectedValue(new Error('redis down')) };
    const processor = new AlertProcessor({ execute: jest.fn() } as any, deadLetterQueue as any);
    jest.spyOn((processor as any).logger, 'error').mockImplementation(() => undefined);

    await expect(
      processor.onFailed(
        {
          id: 'alert-outbox-1',
          name: 'deliver',
          data: { eventId: 'outbox-1' },
          attemptsMade: 5,
          opts: { attempts: 5 },
        } as any,
        new Error('alert failed'),
      ),
    ).resolves.toBeUndefined();
  });
});
