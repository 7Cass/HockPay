/** DTO de saque como a API o devolve. */

export type WithdrawalStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface Withdrawal {
  id: string;
  accountId: string;
  bankAccountId: string;
  amount: number;
  fee: number;
  netAmount: number;
  status: WithdrawalStatus;
  pixE2eId?: string | null;
  paidAt?: string | null;
  failedReason?: string | null;
  processingAttempts: number;
  nextProcessAt?: string | null;
  lastProcessingError?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A regra de saque, em centavos. A mesma que a API usa para recusar. */
export interface WithdrawalRules {
  feeInCents: number;
  minAmountInCents: number;
  maxAmountInCents: number;
  dailyAmountLimitInCents: number;
  dailyCountLimit: number;
}

/** O dia da conta diante da regra: o que já pediu e o que ainda cabe. */
export interface WithdrawalDay {
  requestedAmountInCents: number;
  requestedCount: number;
  remainingAmountInCents: number;
  remainingCount: number;
}

/**
 * `GET /withdrawals/policy` (lojista) e
 * `GET /operator/stores/:id/withdrawal-policy` (mesa).
 *
 * As telas avisam antes com isto, e nenhuma guarda cópia da regra. Quem decide
 * continua sendo o `POST`, e quando os dois divergirem quem aparece é a
 * mensagem dele.
 */
export interface WithdrawalPolicy {
  policy: WithdrawalRules;
  today: WithdrawalDay;
}
