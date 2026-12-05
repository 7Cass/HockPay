import { Environment } from '../../domain/value-objects/environment.vo';

/**
 * O ambiente que o produtor gravou no payload do evento de outbox, ou nada se
 * nao for um valido.
 *
 * Webhook e alerta leem daqui, e os dois tratam "nada" do mesmo jeito: nao
 * entregam para um palpite.
 */
export function eventEnvironment(payload: Record<string, unknown>): Environment | undefined {
  const value = payload.environment;
  return value === Environment.TEST || value === Environment.LIVE ? value : undefined;
}
