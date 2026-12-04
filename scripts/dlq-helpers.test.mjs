import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRequeueOptions,
  buildWebhookResetForRequeue,
  guardExistingTargetJob,
  requeueDlqJob,
} from './dlq-helpers.mjs';

describe('buildRequeueOptions', () => {
  it('builds webhook delivery defaults from the payload event id', () => {
    assert.deepEqual(
      buildRequeueOptions({
        originalQueue: 'webhook-delivery',
        originalJobId: 'job-1',
        payload: { eventId: 'outbox-1' },
      }),
      {
        delay: 0,
        jobId: 'webhook-outbox-1',
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 60000,
        },
        removeOnComplete: {
          count: 1000,
          age: 24 * 60 * 60,
        },
        removeOnFail: {
          age: 7 * 24 * 60 * 60,
        },
      },
    );
  });

  it('builds alert delivery defaults from the payload event id', () => {
    const options = buildRequeueOptions({
      originalQueue: 'alert-delivery',
      originalJobId: 'job-1',
      payload: { eventId: 'outbox-1' },
    });

    assert.equal(options.jobId, 'alert-outbox-1');
    assert.equal(options.attempts, 5);
    assert.deepEqual(options.backoff, {
      type: 'exponential',
      delay: 60000,
    });
  });

  it('uses the original job id for unknown queues', () => {
    assert.deepEqual(
      buildRequeueOptions({
        originalQueue: 'custom-queue',
        originalJobId: 'job-1',
        payload: {},
      }),
      {
        delay: 0,
        jobId: 'job-1',
      },
    );
  });

  it('allows safe original option overrides', () => {
    assert.deepEqual(
      buildRequeueOptions({
        originalQueue: 'webhook-delivery',
        originalJobId: 'job-1',
        payload: { eventId: 'outbox-1' },
        originalJobOptions: {
          attempts: 9,
          backoff: { type: 'fixed', delay: 10 },
          delay: 30,
          jobId: 'manual-job',
          removeOnComplete: false,
          removeOnFail: { count: 10 },
          stackTraceLimit: 100,
        },
      }),
      {
        delay: 30,
        jobId: 'manual-job',
        attempts: 9,
        backoff: { type: 'fixed', delay: 10 },
        removeOnComplete: false,
        removeOnFail: { count: 10 },
      },
    );
  });
});

describe('guardExistingTargetJob', () => {
  it('blocks a completed target job without force', async () => {
    const target = {
      getJob: async () => ({
        getState: async () => 'completed',
      }),
    };

    await assert.rejects(
      guardExistingTargetJob({
        target,
        originalQueue: 'webhook-delivery',
        jobId: 'webhook-outbox-1',
      }),
      /Use --force to replace it/,
    );
  });

  it('returns a completed target job to replace when forced', async () => {
    const existing = { getState: async () => 'completed' };
    const target = { getJob: async () => existing };

    assert.deepEqual(
      await guardExistingTargetJob({
        target,
        originalQueue: 'webhook-delivery',
        jobId: 'webhook-outbox-1',
        force: true,
      }),
      { job: existing, state: 'completed' },
    );
  });

  it('returns the retained failed job without needing force', async () => {
    const existing = { getState: async () => 'failed' };
    const target = { getJob: async () => existing };

    assert.deepEqual(
      await guardExistingTargetJob({
        target,
        originalQueue: 'webhook-delivery',
        jobId: 'webhook-outbox-1',
      }),
      { job: existing, state: 'failed' },
    );
  });

  it('refuses a pending target job even with force, since the add would be dropped', async () => {
    for (const state of ['waiting', 'delayed', 'active']) {
      const target = {
        getJob: async () => ({ getState: async () => state }),
      };

      await assert.rejects(
        guardExistingTargetJob({
          target,
          originalQueue: 'webhook-delivery',
          jobId: 'webhook-outbox-1',
          force: true,
        }),
        new RegExp(`is still ${state}`),
      );
    }
  });
});

function makeDlq(data = {}) {
  return {
    name: 'webhook-dead-letter',
    getJob: async () => ({
      data: {
        originalQueue: 'webhook-delivery',
        originalJobName: 'deliver',
        originalJobId: 'webhook-outbox-1',
        payload: { eventId: 'outbox-1' },
        ...data,
      },
      remove: async () => undefined,
    }),
  };
}

describe('requeueDlqJob', () => {
  it('runs reset before enqueue', async () => {
    const calls = [];
    let added;
    const target = {
      getJob: async () =>
        added ? { getState: async () => 'waiting' } : undefined,
      add: async () => {
        calls.push('enqueue');
        added = { id: 'webhook-outbox-1' };
        return added;
      },
      close: async () => undefined,
    };

    await requeueDlqJob({
      dlq: makeDlq(),
      id: 'dlq-1',
      createQueue: () => target,
      beforeEnqueue: async () => {
        calls.push('reset');
      },
      logger: () => undefined,
    });

    assert.deepEqual(calls, ['reset', 'enqueue']);
  });

  it('revives the retained failed job instead of an add BullMQ would drop', async () => {
    // Cenario real: o job `webhook-<eventId>` que foi para a DLQ continua em
    // `failed` por 7 dias, e `add` com o mesmo id e no-op no BullMQ.
    const calls = [];
    let state = 'failed';
    const existing = {
      id: 'webhook-outbox-1',
      getState: async () => state,
      retry: async (fromState, opts) => {
        calls.push(['retry', fromState, opts]);
        state = 'waiting';
      },
    };
    const target = {
      getJob: async () => existing,
      add: async () => {
        calls.push(['add']);
        return { id: 'webhook-outbox-1' };
      },
      close: async () => undefined,
    };

    const requeued = await requeueDlqJob({
      dlq: makeDlq(),
      id: 'dlq-1',
      createQueue: () => target,
      beforeEnqueue: async () => {
        calls.push(['reset']);
      },
      logger: () => undefined,
    });

    assert.equal(requeued, existing);
    assert.deepEqual(calls, [
      ['reset'],
      ['retry', 'failed', { resetAttemptsMade: true, resetAttemptsStarted: true }],
    ]);
  });

  it('does not reset the database when the target job is still pending', async () => {
    let resetCalled = false;
    const target = {
      getJob: async () => ({ getState: async () => 'delayed' }),
      add: async () => ({ id: 'webhook-outbox-1' }),
      close: async () => undefined,
    };

    await assert.rejects(
      requeueDlqJob({
        dlq: makeDlq(),
        id: 'dlq-1',
        createQueue: () => target,
        force: true,
        beforeEnqueue: async () => {
          resetCalled = true;
        },
        logger: () => undefined,
      }),
      /is still delayed/,
    );
    assert.equal(resetCalled, false);
  });

  it('fails loudly when the add did not leave a runnable job', async () => {
    const logs = [];
    const target = {
      getJob: async () => undefined,
      add: async () => ({ id: 'webhook-outbox-1' }),
      close: async () => undefined,
    };

    await assert.rejects(
      requeueDlqJob({
        dlq: makeDlq(),
        id: 'dlq-1',
        createQueue: () => target,
        logger: (line) => logs.push(line),
      }),
      /did not produce a runnable job/,
    );
    assert.deepEqual(logs, []);
  });
});

describe('buildWebhookResetForRequeue', () => {
  it('builds a filtered webhook reset plan when configIds are present', () => {
    assert.deepEqual(
      buildWebhookResetForRequeue('webhook-dead-letter', {
        originalQueue: 'webhook-delivery',
        outboxEventId: 'outbox-1',
        configIds: ['config-1', 'config-1', 'config-2'],
        payload: { eventId: 'payload-event' },
      }),
      {
        outboxEventId: 'outbox-1',
        configIds: ['config-1', 'config-2'],
      },
    );
  });

  it('uses legacy all-config reset when configIds are absent', () => {
    assert.deepEqual(
      buildWebhookResetForRequeue('webhook-dead-letter', {
        originalQueue: 'webhook-delivery',
        configId: 'legacy-config',
        payload: { eventId: 'outbox-1' },
      }),
      {
        outboxEventId: 'outbox-1',
      },
    );
  });

  it('does not build reset plans for alert DLQ jobs', () => {
    assert.equal(
      buildWebhookResetForRequeue('alert-dead-letter', {
        originalQueue: 'alert-delivery',
        outboxEventId: 'outbox-1',
        payload: { eventId: 'outbox-1' },
      }),
      undefined,
    );
  });
});
