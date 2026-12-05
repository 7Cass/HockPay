import { Environment } from '../../domain/value-objects/environment.vo';

/** De onde vem quem chama: a loja e o ambiente da chave ou da sessao. */
export interface CallerScope {
  storeId: string;
  environment: Environment;
}

/**
 * O registro que quem chama pode tocar: da mesma loja e do mesmo ambiente.
 *
 * Webhook e alerta usam a mesma regra, e por isso a mesma funcao: registro de
 * outra loja ou de outro ambiente se comporta como registro inexistente. Um 403
 * ou uma mensagem diferente contaria a uma chave TEST que existe um destino
 * LIVE com aquele id.
 */
export function isInCallerScope<T extends CallerScope>(
  record: T | null | undefined,
  scope: CallerScope,
): record is T {
  return !!record && record.storeId === scope.storeId && record.environment === scope.environment;
}
