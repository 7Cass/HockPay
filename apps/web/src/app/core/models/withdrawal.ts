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
