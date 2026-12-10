/** DTO de comprovante como a API o devolve. */
import type { CardBrand, PaymentMethod } from './payment-method';

export enum ReceiptStatus {
  ISSUED = 'ISSUED',
  CANCELLED = 'CANCELLED',
}

export interface ReceiptObject {
  id: string;
  receiptNumber: string;
  paymentId: string;
  customerId?: string;
  storeId: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  payeeName: string;
  payeeDocument?: string;
  amount: number;
  fee: number;
  netAmount: number;
  currency: string;
  description?: string;
  paymentMethod?: PaymentMethod;
  /** Só no cartão: a Bandeira e o final. */
  card?: { brand: CardBrand; last4: string };
  items?: Array<{
    name: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }>;
  status: ReceiptStatus;
  issuedAt: Date | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}
