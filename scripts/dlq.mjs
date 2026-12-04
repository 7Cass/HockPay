import { Queue } from 'bullmq';
import {
  OutboxStatus,
  PrismaClient,
  WebhookDeliveryStatus,
} from '@hockpay/database';
import { parseRedisEnv } from '@hockpay/infrastructure';
import {
  buildWebhookResetForRequeue,
  formatConfigIds,
  requeueDlqJob,
} from './dlq-helpers.mjs';

const QUEUE_ALIASES = {
  webhook: 'webhook-dead-letter',
  alert: 'alert-dead-letter',
  'webhook-dead-letter': 'webhook-dead-letter',
  'alert-dead-letter': 'alert-dead-letter',
};

const command = process.argv[2];
const queueArg = process.argv[3];
const jobId = process.argv[4];

// Mesma leitura do worker: REDIS_URL (com senha, db e TLS) ou
// REDIS_HOST/REDIS_PORT. Ler so HOST/PORT fazia o script falar com outro Redis
// e responder "is empty" para uma DLQ cheia.
const redis = parseRedisEnv(process.env);
const connection = redis.connection;
const REQUEUE_WATCHDOG_MS = 45 * 60 * 1000;

main().catch((error) => {
  console.error(`[dlq] ${formatError(error)}`);
  process.exitCode = 1;
});

async function main() {
  if (!command || !queueArg) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  const queueName = resolveQueueName(queueArg);
  const dlq = new Queue(queueName, { connection });

  try {
    if (command === 'list') {
      await listJobs(dlq);
      return;
    }

    if (command === 'show') {
      requireJobId();
      await showJob(dlq, jobId);
      return;
    }

    if (command === 'requeue') {
      requireJobId();
      await requeueDlqJob({
        dlq,
        id: jobId,
        createQueue: (name) => new Queue(name, { connection }),
        force: hasFlag('--force'),
        remove: hasFlag('--remove'),
        beforeEnqueue: ({ data, dlqName }) =>
          resetCanonicalWebhookDeliveryForRequeue(dlqName, data),
      });
      return;
    }

    printUsage();
    process.exitCode = 1;
  } finally {
    await dlq.close();
  }
}

async function listJobs(dlq) {
  const limit = readNumberFlag('--limit', 20);
  const jobs = await dlq.getJobs(
    ['waiting', 'delayed', 'paused', 'failed'],
    0,
    limit - 1,
    false,
  );

  if (jobs.length === 0) {
    console.log(`[dlq] ${dlq.name} is empty on ${redis.displayName}`);
    return;
  }

  for (const job of jobs) {
    const data = job.data ?? {};
    console.log(
      [
        `id=${job.id}`,
        `originalQueue=${data.originalQueue ?? 'unknown'}`,
        `originalJobId=${data.originalJobId ?? 'unknown'}`,
        `outboxEventId=${data.outboxEventId ?? 'unknown'}`,
        `configIds=${formatConfigIds(data)}`,
        `requestId=${data.requestId ?? 'unknown'}`,
        `attemptsMade=${data.attemptsMade ?? 'unknown'}`,
        `timestamp=${data.timestamp ?? 'unknown'}`,
        `failedReason=${data.failedReason ?? 'unknown'}`,
      ].join(' '),
    );
  }
}

async function showJob(dlq, id) {
  const job = await dlq.getJob(id);
  if (!job) {
    throw new Error(`DLQ job ${id} was not found in ${dlq.name}`);
  }

  console.log(
    JSON.stringify({ id: job.id, name: job.name, data: job.data }, null, 2),
  );
}

async function resetCanonicalWebhookDeliveryForRequeue(dlqName, data) {
  const reset = buildWebhookResetForRequeue(dlqName, data);
  if (!reset) {
    return;
  }

  const prisma = new PrismaClient();
  try {
    await prisma.webhookLog.updateMany({
      where: {
        outboxEventId: reset.outboxEventId,
        status: { not: WebhookDeliveryStatus.DELIVERED },
        ...(reset.configIds ? { configId: { in: reset.configIds } } : {}),
      },
      data: {
        status: WebhookDeliveryStatus.PENDING,
        attempt: 0,
        nextRetryAt: null,
        failedAt: null,
        lastError: null,
        responseStatus: null,
        responseBody: null,
      },
    });

    await prisma.outboxEvent.updateMany({
      where: { id: reset.outboxEventId },
      data: {
        status: OutboxStatus.DISPATCHED,
        processedAt: null,
        retryCount: 0,
        nextRetryAt: new Date(Date.now() + REQUEUE_WATCHDOG_MS),
        errorMessage: null,
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}

function resolveQueueName(value) {
  const queueName = QUEUE_ALIASES[value];
  if (!queueName) {
    throw new Error(
      `Unknown DLQ "${value}". Use webhook, alert, webhook-dead-letter, or alert-dead-letter.`,
    );
  }
  return queueName;
}

function requireJobId() {
  if (!jobId) {
    throw new Error(`${command} requires a DLQ job id`);
  }
}

function readNumberFlag(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;

  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function printUsage() {
  console.log(`Usage:
  node scripts/dlq.mjs list <webhook|alert> [--limit 20]
  node scripts/dlq.mjs show <webhook|alert> <dlqJobId>
  node scripts/dlq.mjs requeue <webhook|alert> <dlqJobId> [--remove] [--force]

Environment (same rules as the worker; the pnpm script loads .env and
apps/worker/.env when they exist, and the shell environment wins):
  REDIS_URL=redis://localhost:6379  or  REDIS_HOST=localhost REDIS_PORT=6379
  DATABASE_URL (used to reset webhook_logs/outbox_events on requeue)`);
}
