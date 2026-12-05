import { WebhookConfig } from '../../domain/entities/webhook-config.entity';
import { WebhookConfigNotFoundError } from '../../domain/errors/webhook-config-not-found.error';
import { IWebhookConfigRepository } from '../../domain/repositories/webhook-config.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';

/**
 * O config que quem chama pode tocar: da mesma loja e do mesmo ambiente.
 *
 * Config de outra loja ou de outro ambiente responde exatamente como config
 * inexistente. Um 403 ou uma mensagem diferente contaria a uma chave TEST que
 * existe um destino LIVE com aquele id.
 */
export async function findScopedWebhookConfig(
  repository: Pick<IWebhookConfigRepository, 'findById'>,
  scope: { configId: string; storeId: string; environment: Environment },
): Promise<WebhookConfig> {
  const config = await repository.findById(scope.configId);
  if (!config || config.storeId !== scope.storeId || config.environment !== scope.environment) {
    throw new WebhookConfigNotFoundError(scope.configId);
  }
  return config;
}
