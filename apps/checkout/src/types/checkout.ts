export type PaymentStatus = 'PENDING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED' | 'FAILED' | 'REFUNDED';
export type SessionStatus = 'OPEN' | 'COMPLETED' | 'EXPIRED';
export type Environment = 'TEST' | 'LIVE';
export type CustomerCollectionMode = 'IDENTIFIED' | 'GUEST';

export interface CheckoutSessionCustomerInputState {
  hasDocument: boolean;
  hasName: boolean;
  hasEmail: boolean;
  maskedDocument?: string;
  maskedName?: string;
  maskedEmail?: string;
}

export interface CheckoutPayment {
  id: string;
  amount: number;
  currency: string;
  description?: string;
  items?: CheckoutLineItem[];
  status: PaymentStatus;
  environment: Environment;
  pixCharge?: PixCharge;
  expiresAt: string;
  paidAt?: string;
  createdAt: string;
}

export interface CheckoutLineItem {
  id?: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  imageUrl?: string;
}

export interface PixCharge {
  id: string;
  status: 'OPEN' | 'PAID' | 'EXPIRED' | 'CANCELLED';
  pixQrCode: string;
  pixCopyPaste: string;
  pixTxId: string;
  expiresAt: string | null;
}

export interface CheckoutSession {
  id: string;
  amount: number;
  currency: string;
  description: string | null;
  items: CheckoutLineItem[];
  customerCollectionMode: CustomerCollectionMode;
  customerInputState: CheckoutSessionCustomerInputState;
  status: SessionStatus;
  expiresAt: string;
  store: {
    name: string;
  };
  paymentId: string | null;
  payment?: CheckoutPayment;
  successUrl: string | null;
  cancelUrl: string | null;
}

export type PaymentLinkStatus = 'ACTIVE' | 'OPENED' | 'PAID' | 'EXPIRED' | 'CANCELLED';

export interface PaymentLinkPublicSession {
  paymentLink: {
    id: string;
    publicToken: string;
    amount: number;
    currency: string;
    title: string | null;
    description: string | null;
    items: CheckoutLineItem[];
    status: PaymentLinkStatus;
    expiresAt: string | null;
    cancelledAt: string | null;
  };
  pixCharge: PixCharge;
  lastPayment?: CheckoutPayment | null;
  actions: {
    canPay: boolean;
    canFail: boolean;
  };
}

export const TERMINAL_STATUSES: PaymentStatus[] = ['CONFIRMED', 'RELEASED', 'EXPIRED', 'FAILED', 'REFUNDED'];

export function isTerminalStatus(status: PaymentStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
