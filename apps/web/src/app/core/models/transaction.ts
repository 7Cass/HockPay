export type TransactionType =
  | 'PAYMENT_RECEIVED'
  | 'PAYMENT_RELEASED'
  | 'REFUND_DEDUCTED'
  | 'NEGATIVE_COMPENSATED'
  | 'WITHDRAWAL_RESERVED'
  | 'WITHDRAWAL_SENT'
  | 'WITHDRAWAL_REVERSED'
  | 'FEE_CHARGED'
  | 'ADJUSTMENT'
  | 'DISPUTE_OPENED'
  | 'DISPUTE_WON'
  | 'DISPUTE_LOST';

export interface TransactionObject {
  id: string;
  accountId: string;
  // `string & {}`, e não `string`: aceita o que a API mandar a mais sem apagar
  // os valores conhecidos do tipo (com `| string` a união inteira vira `string`).
  type: TransactionType | (string & {});
  amount: number;
  fee: number;
  netAmount: number;
  balanceAfter: number;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}
