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

/**
 * A próxima Liberação, que sai junto do saldo: a data prevista mais próxima e
 * o líquido que cai naquele dia de Brasília. `at` pode já ter vencido, quando
 * só falta a próxima execução do job.
 */
export interface NextRelease {
  at: string;
  amount: number;
}
