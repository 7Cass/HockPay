export type PaymentStatus =
  'PENDING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED' | 'FAILED' | 'REFUNDED';
export type SessionStatus = 'OPEN' | 'COMPLETED' | 'EXPIRED';
export type Environment = 'TEST' | 'LIVE';
export type CustomerCollectionMode = 'IDENTIFIED' | 'GUEST';
/** Os metodos que uma checkout session pode aceitar. */
export type CheckoutPaymentMethod = 'PIX' | 'CREDIT_CARD';
export type CardBrand = 'VISA' | 'MASTERCARD';

/** O cartao como a API devolve: Bandeira, final e validade. Nunca o numero nem o CVV. */
export interface PaymentCard {
  brand: CardBrand;
  last4: string;
  expMonth: number;
  expYear: number;
}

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
  /** Ausente em respostas antigas, que eram sempre Pix. */
  paymentMethod?: CheckoutPaymentMethod;
  card?: PaymentCard;
  /** So no cartao recusado: o codigo da Recusa (`insufficient_funds`...). */
  declineReason?: string;
  pixCharge?: PixCharge;
  /** Ausente no cartao, que nasce decidido e nao expira. */
  expiresAt?: string;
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
  /** No LIVE os Cartoes de teste levam o rotulo "simulado". */
  environment?: Environment;
  /** Os metodos que o comprador pode escolher. Ausente em API antiga: so Pix. */
  paymentMethods?: CheckoutPaymentMethod[];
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

export const TERMINAL_STATUSES: PaymentStatus[] = [
  'CONFIRMED',
  'RELEASED',
  'EXPIRED',
  'FAILED',
  'REFUNDED',
];

export function isTerminalStatus(status: PaymentStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
