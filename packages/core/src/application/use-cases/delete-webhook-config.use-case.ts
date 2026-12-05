import { Environment, IWebhookConfigRepository } from '../..';
import { findScopedWebhookConfig } from '../services/webhook-config-scope';

/**
 * Input for deleting a webhook config.
 */
export interface IDeleteWebhookConfigInput {
  configId: string;
  storeId: string;
  environment: Environment;
}

/**
 * Use case for deleting a webhook configuration.
 */
export class DeleteWebhookConfigUseCase {
  constructor(private readonly webhookConfigRepository: IWebhookConfigRepository) {}

  async execute(input: IDeleteWebhookConfigInput): Promise<void> {
    const webhookConfig = await findScopedWebhookConfig(this.webhookConfigRepository, input);

    await this.webhookConfigRepository.delete(webhookConfig.id);
  }
}
