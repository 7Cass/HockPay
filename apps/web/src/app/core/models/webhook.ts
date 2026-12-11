import type { ApiEnvironment } from './environment';

/** DTOs de webhook como a API os devolve. */

/**
 * Estado do circuit breaker daquele destino. O worker abre o circuito depois de
 * falhas de transporte seguidas (timeout, DNS, recusa), e enquanto ele estiver
 * aberto nenhuma entrega e tentada -- e por isso que o lojista precisa ver.
 */
export interface WebhookCircuit {
  state: 'closed' | 'open';
  consecutiveFailures: number;
  openUntil?: string;
}

export interface WebhookConfig {
  id: string;
  /** O destino só recebe eventos deste ambiente. */
  environment: ApiEnvironment;
  url: string;
  prefix: string;
  events: string[];
  isActive: boolean;
  circuit?: WebhookCircuit;
  createdAt: string;
  updatedAt: string;
}

export type WebhookDeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL';

export interface WebhookLog {
  id: string;
  configId: string;
  /** Herdado do config. Só a leitura da mesa de operação manda. */
  environment?: ApiEnvironment;
  paymentId?: string;
  outboxEventId?: string;
  requestId?: string;
  deliveryId: string;
  eventType: string;
  payload: Record<string, unknown>;
  requestHeaders?: Record<string, string>;
  responseStatus?: number;
  responseBody?: string;
  status?: WebhookDeliveryStatus;
  attempt: number;
  maxAttempts: number;
  nextRetryAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  lastError?: string;
  createdAt: string;
}
