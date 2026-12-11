import type { ApiEnvironment } from './environment';

/**
 * DTO de saldo como a API o devolve (`GET /accounts/me` para o lojista, e a
 * leitura da conta da loja na mesa): centavos, por ambiente.
 */
export interface Account {
  id: string;
  storeId: string;
  environment: ApiEnvironment;
  available: number;
  pending: number;
  blocked: number;
  currency: string;
  updatedAt: string;
}
