import {
  Environment,
  IWebhookConfigRepository,
  IWebhookInboxEventRepository,
  WebhookInboxEvent,
} from '../..';
import { findScopedWebhookConfig } from '../services/webhook-config-scope';

export interface IListWebhookInboxEventsInput {
  storeId: string;
  environment: Environment;
  configId: string;
  page?: number;
  limit?: number;
}

export interface IListWebhookInboxEventsOutput {
  events: WebhookInboxEvent[];
  total: number;
  page: number;
  limit: number;
}

export class ListWebhookInboxEventsUseCase {
  constructor(
    private readonly webhookInboxEventRepository: IWebhookInboxEventRepository,
    private readonly webhookConfigRepository: IWebhookConfigRepository,
  ) {}

  async execute(input: IListWebhookInboxEventsInput): Promise<IListWebhookInboxEventsOutput> {
    // O evento recebido herda o ambiente da inbox que o recebeu.
    await findScopedWebhookConfig(this.webhookConfigRepository, input);

    const page = input.page ?? 1;
    const limit = Math.min(input.limit ?? 50, 100);
    const [events, total] = await Promise.all([
      this.webhookInboxEventRepository.findByConfigId(input.configId, {
        page,
        limit,
      }),
      this.webhookInboxEventRepository.countByConfigId(input.configId),
    ]);

    return { events, total, page, limit };
  }
}
