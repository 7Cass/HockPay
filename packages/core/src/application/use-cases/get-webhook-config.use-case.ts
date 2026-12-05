import { Environment, IWebhookConfigRepository, WebhookConfig } from '../..';
import { findScopedWebhookConfig } from '../services/webhook-config-scope';

/**
 * Input for getting a webhook config.
 */
export interface IGetWebhookConfigInput {
  configId: string;
  storeId: string;
  environment: Environment;
}

/**
 * Output of getting a webhook config.
 */
export interface IGetWebhookConfigOutput {
  webhookConfig: WebhookConfig;
}

/**
 * Use case for getting a single webhook configuration.
 * Validates that the config belongs to the store and to the caller's environment.
 */
export class GetWebhookConfigUseCase {
  constructor(private readonly webhookConfigRepository: IWebhookConfigRepository) {}

  async execute(input: IGetWebhookConfigInput): Promise<IGetWebhookConfigOutput> {
    const webhookConfig = await findScopedWebhookConfig(this.webhookConfigRepository, input);

    return { webhookConfig };
  }
}
