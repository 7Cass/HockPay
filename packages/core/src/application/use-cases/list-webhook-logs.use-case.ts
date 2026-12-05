import {
  IWebhookLogRepository,
  IWebhookConfigRepository,
  WebhookLog,
  WebhookDeliveryStatus,
  WebhookConfigNotFoundError,
  WebhookConfigEnvironmentScope,
} from '../..';
import { findScopedWebhookConfig } from '../services/webhook-config-scope';

/**
 * Input for listing webhook logs.
 */
export interface IListWebhookLogsInput {
  storeId: string;
  /**
   * O ambiente de quem chama: o log herda o ambiente do config. `'ALL'` so
   * para a mesa de operacao.
   */
  environment: WebhookConfigEnvironmentScope;
  configId?: string;
  page?: number;
  limit?: number;
  status?: 'pending' | 'delivered' | 'failed';
}

/**
 * Output of listing webhook logs.
 */
export interface IListWebhookLogsOutput {
  logs: WebhookLog[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Use case for listing webhook delivery logs.
 */
export class ListWebhookLogsUseCase {
  constructor(
    private readonly webhookLogRepository: IWebhookLogRepository,
    private readonly webhookConfigRepository: IWebhookConfigRepository,
  ) {}

  async execute(input: IListWebhookLogsInput): Promise<IListWebhookLogsOutput> {
    const page = input.page ?? 1;
    const limit = Math.min(input.limit ?? 50, 100);

    // If configId is provided, validate ownership (store and environment)
    if (input.configId) {
      if (input.environment === 'ALL') {
        const config = await this.webhookConfigRepository.findById(input.configId);
        if (!config || config.storeId !== input.storeId) {
          throw new WebhookConfigNotFoundError(input.configId);
        }
      } else {
        await findScopedWebhookConfig(this.webhookConfigRepository, {
          configId: input.configId,
          storeId: input.storeId,
          environment: input.environment,
        });
      }

      const [logs, total] = await Promise.all([
        this.webhookLogRepository.findByConfigId(input.configId, {
          page,
          limit,
          status: input.status,
        }),
        this.webhookLogRepository.countByConfigId(input.configId, input.status),
      ]);

      return {
        logs,
        total,
        page,
        limit,
      };
    }

    // If no configId, get all configs of the store in scope and their logs
    const configs = await this.webhookConfigRepository.findByStoreId(
      input.storeId,
      input.environment,
    );
    const allLogs: WebhookLog[] = [];

    for (const config of configs) {
      const logs = await this.webhookLogRepository.findByConfigId(config.id, { limit });
      allLogs.push(...logs);
    }

    // Sort by createdAt descending
    allLogs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const filteredLogs = this.filterByStatus(allLogs, input.status);
    const paginatedLogs = filteredLogs.slice((page - 1) * limit, page * limit);

    return {
      logs: paginatedLogs,
      total: filteredLogs.length,
      page,
      limit,
    };
  }

  private filterByStatus(
    logs: WebhookLog[],
    status?: 'pending' | 'delivered' | 'failed',
  ): WebhookLog[] {
    if (!status) return logs;

    switch (status) {
      case 'delivered':
        return logs.filter((log) => log.isDelivered());
      case 'failed':
        return logs.filter((log) => log.isFailed());
      case 'pending':
        return logs.filter((log) => log.status === WebhookDeliveryStatus.PENDING);
      default:
        return logs;
    }
  }
}
