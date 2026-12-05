import { AlertConfig } from '../entities/alert-config.entity';
import { Environment } from '../value-objects/environment.vo';

/**
 * Repository interface for AlertConfig.
 *
 * Toda leitura de lista pede o ambiente: alerta e da loja *e* do ambiente. Nao
 * existe leitura `'ALL'` porque ninguem fora do lojista le alertas -- a mesa de
 * operacao nao tem tela de alerta.
 */
export interface IAlertConfigRepository {
  save(config: AlertConfig): Promise<void>;
  update(config: AlertConfig): Promise<void>;
  findById(id: string): Promise<AlertConfig | null>;
  /** Os alertas da loja no ambiente de quem chama. */
  findByStoreId(storeId: string, environment: Environment): Promise<AlertConfig[]>;
  /** Alertas ativos do ambiente do evento que assinam este tipo de evento. */
  findActiveForEvent(
    storeId: string,
    environment: Environment,
    eventType: string,
  ): Promise<AlertConfig[]>;
  delete(id: string): Promise<void>;
}
