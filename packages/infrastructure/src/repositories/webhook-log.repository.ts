import { Prisma, PrismaClient, WebhookLog as PrismaWebhookLog } from '@hockpay/database';
import {
  IWebhookLogRepository,
  FindWebhookLogsByConfigIdOptions,
  WebhookLogStatus,
  WebhookLog,
  WebhookDeliveryStatus,
  WebhookLogProps,
} from '@hockpay/core';
import {
  fromPrismaJson,
  fromPrismaJsonObject,
  toDomainWebhookDeliveryStatus,
  toNullable,
  toOptionalPrismaJson,
  toPrismaJson,
} from './prisma-mapping';

/**
 * Infrastructure implementation of IWebhookLogRepository.
 * Shared between API and Worker.
 */
export class WebhookLogRepository implements IWebhookLogRepository {
  constructor(private readonly prisma: PrismaClient | Prisma.TransactionClient) {}

  async save(log: WebhookLog): Promise<void> {
    await this.prisma.webhookLog.create({
      data: this.toCreateData(log),
    });
  }

  async update(log: WebhookLog): Promise<void> {
    await this.prisma.webhookLog.update({
      where: { id: log.id },
      data: this.toUpdateData(log),
    });
  }

  async upsertDelivery(log: WebhookLog): Promise<void> {
    if (!log.outboxEventId) {
      await this.save(log);
      return;
    }

    await this.prisma.webhookLog.upsert({
      where: {
        configId_outboxEventId: {
          configId: log.configId,
          outboxEventId: log.outboxEventId,
        },
      },
      create: this.toCreateData(log),
      update: this.toUpdateData(log),
    });
  }

  async findById(id: string): Promise<WebhookLog | null> {
    const prismaLog = await this.prisma.webhookLog.findUnique({
      where: { id },
    });

    if (!prismaLog) {
      return null;
    }

    return this.toDomain(prismaLog);
  }

  async findByConfigAndOutboxEvent(
    configId: string,
    outboxEventId: string,
  ): Promise<WebhookLog | null> {
    const prismaLog = await this.prisma.webhookLog.findFirst({
      where: {
        configId,
        outboxEventId,
      },
    });

    if (!prismaLog) {
      return null;
    }

    return this.toDomain(prismaLog);
  }

  async findByOutboxEventId(outboxEventId: string): Promise<WebhookLog[]> {
    const logs = await this.prisma.webhookLog.findMany({
      where: { outboxEventId },
      orderBy: { createdAt: 'asc' },
    });

    return logs.map((l) => this.toDomain(l));
  }

  async findByConfigId(
    configId: string,
    options: FindWebhookLogsByConfigIdOptions = {},
  ): Promise<WebhookLog[]> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 50;
    const logs = await this.prisma.webhookLog.findMany({
      where: this.buildConfigStatusWhere(configId, options.status),
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return logs.map((l) => this.toDomain(l));
  }

  async findByPaymentId(paymentId: string): Promise<WebhookLog[]> {
    const logs = await this.prisma.webhookLog.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
    });

    return logs.map((l) => this.toDomain(l));
  }

  async findFailedPendingRetry(limit: number): Promise<WebhookLog[]> {
    const logs = await this.prisma.webhookLog.findMany({
      where: {
        status: WebhookDeliveryStatus.FAILED_RETRYABLE,
        nextRetryAt: { lte: new Date() },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    return logs.map((l) => this.toDomain(l));
  }

  async deleteOldLogs(olderThanDays: number): Promise<number> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);

    const result = await this.prisma.webhookLog.deleteMany({
      where: {
        createdAt: { lt: cutoffDate },
      },
    });

    return result.count;
  }

  async countByConfigId(configId: string, status?: WebhookLogStatus): Promise<number> {
    return this.prisma.webhookLog.count({
      where: this.buildConfigStatusWhere(configId, status),
    });
  }

  async markOutboxDeliveriesFinalFailure(
    outboxEventId: string,
    error: string,
    attemptsMade?: number,
  ): Promise<number> {
    const result = await this.prisma.webhookLog.updateMany({
      where: {
        outboxEventId,
        status: { not: WebhookDeliveryStatus.DELIVERED },
      },
      data: {
        status: WebhookDeliveryStatus.FAILED_FINAL,
        ...(attemptsMade !== undefined ? { attempt: attemptsMade } : {}),
        nextRetryAt: null,
        failedAt: new Date(),
        lastError: error,
      },
    });

    return result.count;
  }

  async resetOutboxDeliveriesForRequeue(
    outboxEventId: string,
    configIds?: string[],
  ): Promise<number> {
    const result = await this.prisma.webhookLog.updateMany({
      where: {
        outboxEventId,
        status: { not: WebhookDeliveryStatus.DELIVERED },
        ...(configIds && configIds.length > 0 ? { configId: { in: configIds } } : {}),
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

    return result.count;
  }

  private buildConfigStatusWhere(configId: string, status?: WebhookLogStatus) {
    switch (status) {
      case 'delivered':
        return {
          configId,
          status: WebhookDeliveryStatus.DELIVERED,
        };
      case 'failed':
        return {
          configId,
          status: {
            in: [WebhookDeliveryStatus.FAILED_RETRYABLE, WebhookDeliveryStatus.FAILED_FINAL],
          },
        };
      case 'pending':
        return {
          configId,
          status: WebhookDeliveryStatus.PENDING,
        };
      default:
        return { configId };
    }
  }

  private toCreateData(log: WebhookLog): Prisma.WebhookLogUncheckedCreateInput {
    return {
      id: log.id,
      configId: log.configId,
      paymentId: log.paymentId,
      aggregateType: log.aggregateType,
      aggregateId: log.aggregateId,
      outboxEventId: log.outboxEventId,
      requestId: log.requestId,
      eventType: log.eventType,
      payload: toPrismaJson(log.payload),
      requestHeaders: toOptionalPrismaJson(log.requestHeaders),
      responseStatus: log.responseStatus,
      responseBody: log.responseBody,
      status: log.status,
      attempt: log.attempt,
      maxAttempts: log.maxAttempts,
      nextRetryAt: log.nextRetryAt,
      deliveredAt: log.deliveredAt,
      failedAt: log.failedAt,
      lastError: log.lastError,
      createdAt: log.createdAt,
    };
  }

  private toUpdateData(log: WebhookLog): Prisma.WebhookLogUncheckedUpdateInput {
    return {
      requestId: log.requestId,
      aggregateType: log.aggregateType,
      aggregateId: log.aggregateId,
      requestHeaders: toOptionalPrismaJson(log.requestHeaders),
      responseStatus: toNullable(log.responseStatus),
      responseBody: toNullable(log.responseBody),
      status: log.status,
      attempt: log.attempt,
      maxAttempts: log.maxAttempts,
      nextRetryAt: toNullable(log.nextRetryAt),
      deliveredAt: toNullable(log.deliveredAt),
      failedAt: toNullable(log.failedAt),
      lastError: toNullable(log.lastError),
    };
  }

  private toDomain(prismaLog: PrismaWebhookLog): WebhookLog {
    const props: WebhookLogProps = {
      id: prismaLog.id,
      configId: prismaLog.configId,
      paymentId: prismaLog.paymentId ?? undefined,
      aggregateType: prismaLog.aggregateType ?? undefined,
      aggregateId: prismaLog.aggregateId ?? undefined,
      outboxEventId: prismaLog.outboxEventId ?? undefined,
      requestId: prismaLog.requestId ?? undefined,
      eventType: prismaLog.eventType,
      payload: fromPrismaJson<Record<string, unknown>>(prismaLog.payload),
      requestHeaders: fromPrismaJsonObject<Record<string, string>>(prismaLog.requestHeaders),
      responseStatus: prismaLog.responseStatus ?? undefined,
      responseBody: prismaLog.responseBody ?? undefined,
      status: toDomainWebhookDeliveryStatus(prismaLog.status),
      attempt: prismaLog.attempt,
      maxAttempts: prismaLog.maxAttempts,
      nextRetryAt: prismaLog.nextRetryAt ?? undefined,
      deliveredAt: prismaLog.deliveredAt ?? undefined,
      failedAt: prismaLog.failedAt ?? undefined,
      lastError: prismaLog.lastError ?? undefined,
      createdAt: prismaLog.createdAt,
    };

    return WebhookLog.reconstitute(props);
  }
}
