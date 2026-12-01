/** DTO de destino Pix como a API o devolve. */

export type PixKeyType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';

export interface BankAccount {
  id: string;
  storeId: string;
  pixKey: string;
  pixKeyType: PixKeyType;
  holderName: string;
  holderDocument: string;
  isDefault: boolean;
  isVerified: boolean;
  hasWithdrawals: boolean;
  hasActiveWithdrawals: boolean;
  withdrawalCount: number;
  activeWithdrawalCount: number;
  createdAt: string;
  updatedAt: string;
}
