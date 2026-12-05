import { AlertConfig } from '../../domain/entities/alert-config.entity';
import { AlertConfigNotFoundError } from '../../domain/errors/alert-config-not-found.error';
import { IAlertConfigRepository } from '../../domain/repositories/alert-config.repository.interface';
import { CallerScope, isInCallerScope } from './caller-scope';

/**
 * O alerta que quem chama pode tocar: da mesma loja e do mesmo ambiente.
 *
 * A mesma regra do webhook (`findScopedWebhookConfig`): alerta de outra loja ou
 * de outro ambiente responde exatamente como alerta inexistente.
 */
export async function findScopedAlertConfig(
  repository: Pick<IAlertConfigRepository, 'findById'>,
  scope: CallerScope & { configId: string },
): Promise<AlertConfig> {
  const config = await repository.findById(scope.configId);
  if (!isInCallerScope(config, scope)) {
    throw new AlertConfigNotFoundError(scope.configId);
  }
  return config;
}
