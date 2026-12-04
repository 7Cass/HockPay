import { PrismaClient, WebhookInboxEvent as PrismaWebhookInboxEvent } from '@hockpay/database';
import {
  IWebhookInboxEventRepository,
  ListWebhookInboxEventsOptions,
  WebhookInboxEvent,
  WebhookInboxEventProps,
} from '@hockpay/core';
import {
  fromPrismaJson,
  fromPrismaJsonObject,
  toOptionalPrismaJson,
  toPrismaJson,
} from './prisma-mapping';

export class WebhookInboxEventRepository implements IWebhookInboxEventRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(event: WebhookInboxEvent): Promise<void> {
    await this.prisma.webhookInboxEvent.create({
      data: {
        id: event.id,
        storeId: event.storeId,
        configId: event.configId,
        eventType: event.eventType,
        payload: toPrismaJson(event.payload),
        requestHeaders: toOptionalPrismaJson(event.requestHeaders),
        requestId: event.requestId,
        deliveryId: event.deliveryId,
        outboxEventId: event.outboxEventId,
        paymentId: event.paymentId,
        signatureValid: event.signatureValid,
        receivedAt: event.receivedAt,
      },
    });
  }

  async findByConfigId(
    configId: string,
    options: ListWebhookInboxEventsOptions = {},
  ): Promise<WebhookInboxEvent[]> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 50;
    const events = await this.prisma.webhookInboxEvent.findMany({
      where: { configId },
      orderBy: { receivedAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return events.map((event) => this.toDomain(event));
  }

  async countByConfigId(configId: string): Promise<number> {
    return this.prisma.webhookInboxEvent.count({
      where: { configId },
    });
  }

  async deleteInvalidBeyond(configId: string, keep: number): Promise<void> {
    const stale = await this.prisma.webhookInboxEvent.findMany({
      where: { configId, signatureValid: false },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      skip: keep,
      select: { id: true },
    });
    if (stale.length === 0) {
      return;
    }

    await this.prisma.webhookInboxEvent.deleteMany({
      where: { id: { in: stale.map((event) => event.id) } },
    });
  }

  private toDomain(prismaEvent: PrismaWebhookInboxEvent): WebhookInboxEvent {
    const props: WebhookInboxEventProps = {
      id: prismaEvent.id,
      storeId: prismaEvent.storeId,
      configId: prismaEvent.configId,
      eventType: prismaEvent.eventType,
      payload: fromPrismaJson<Record<string, unknown>>(prismaEvent.payload),
      requestHeaders: fromPrismaJsonObject<Record<string, string>>(prismaEvent.requestHeaders),
      requestId: prismaEvent.requestId ?? undefined,
      deliveryId: prismaEvent.deliveryId ?? undefined,
      outboxEventId: prismaEvent.outboxEventId ?? undefined,
      paymentId: prismaEvent.paymentId ?? undefined,
      signatureValid: prismaEvent.signatureValid,
      receivedAt: prismaEvent.receivedAt,
    };

    return WebhookInboxEvent.reconstitute(props);
  }
}
