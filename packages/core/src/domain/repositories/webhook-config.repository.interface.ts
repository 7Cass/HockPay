import { WebhookConfig } from '../entities/webhook-config.entity';
import { Environment } from '../value-objects/environment.vo';

/**
 * De que ambiente(s) uma leitura de configs pode ver.
 *
 * `'ALL'` existe para a mesa de operacao, que investiga a loja inteira. Nao e
 * default de nada: quem quer os dois ambientes precisa pedir pelo nome.
 */
export type WebhookConfigEnvironmentScope = Environment | 'ALL';

/**
 * Repository interface for WebhookConfig aggregate.
 *
 * Provides persistence operations for webhook configurations.
 */
export interface IWebhookConfigRepository {
  /**
   * Save a new webhook config.
   */
  save(config: WebhookConfig): Promise<void>;

  /**
   * Update an existing webhook config.
   */
  update(config: WebhookConfig): Promise<void>;

  /**
   * Find a webhook config by ID.
   */
  findById(id: string): Promise<WebhookConfig | null>;

  /**
   * Find the webhook configs of a store in the given environment scope.
   */
  findByStoreId(
    storeId: string,
    environment: WebhookConfigEnvironmentScope,
  ): Promise<WebhookConfig[]>;

  /**
   * Find active webhook configs that should receive a specific event.
   *
   * @param storeId - The store ID
   * @param environment - Only configs of the event's own environment
   * @param eventType - The event type to match
   */
  findActiveForEvent(
    storeId: string,
    environment: Environment,
    eventType: string,
  ): Promise<WebhookConfig[]>;

  /**
   * Delete a webhook config.
   */
  delete(id: string): Promise<void>;
}
