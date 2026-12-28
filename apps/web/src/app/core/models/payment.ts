/**
 * DTOs de pagamento como a API os devolve.
 *
 * Moravam em `services/payment.service.ts`, ao lado de um servico que nenhuma
 * tela usa mais desde a fatia 7 do console. O servico saiu; a forma do contrato
 * fica aqui, onde as duas costuras (`merchant/` e `admin/`) a buscam.
 */
import type { PaymentDisputeSummary } from './dispute';
import type { CardBrand, PaymentMethod } from './payment-method';
import type { ReceiptObject } from './receipt';
import type { TransactionObject } from './transaction';

export enum PaymentStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  RELEASED = 'RELEASED',
  EXPIRED = 'EXPIRED',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
}

export interface PaymentObject {
  id: string;
  storeId: string;
  customerId?: string;
  externalId?: string;
  paymentLinkId?: string;
  paymentOrigin?: string;
  attemptNumber?: number;
  attemptCount?: number;
  isLatestAttempt?: boolean;
  amount: number;
  fee: number;
  netAmount: number;
  currency: string;
  description?: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  status: PaymentStatus;
  environment?: string;
  paymentMethod?: PaymentMethod;
  /** Só no cartão: Bandeira, final e validade. O Hockpay não guarda o resto. */
  card?: PaymentCard;
  paymentDetails?: Record<string, unknown>;
  acquirerId?: string;
  totalRefunded?: number;
  items?: PaymentLineItem[];
  pixChargeId?: string;
  pixCharge?: {
    id: string;
    status: string;
    pixTxId: string;
    pixQrCode?: string;
    pixCopyPaste?: string;
    expiresAt?: Date | string | null;
  };
  checkoutUrl?: string;
  /** Nulo no cartão, que nasce decidido e não expira. */
  expiresAt?: Date | string | null;
  paidAt?: Date;
  /**
   * Quando a Liberação está prevista. Ausente até a confirmação, e em pagamento
   * liberado antes de o campo existir. É dia de Brasília: ver `brasiliaDate`.
   */
  expectedReleaseAt?: Date | string;
  releasedAt?: Date;
  failedReason?: string;
  failedAt?: Date | string;
  /** A Disputa do pagamento, ou nulo. O status do pagamento nao muda com ela. */
  dispute?: PaymentDisputeSummary | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentCard {
  brand: CardBrand;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface PaymentLineItem {
  id?: string;
  productId?: string;
  productExternalId?: string;
  name: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  imageUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface CheckoutSessionObject {
  id: string;
  storeId: string;
  amount: number;
  currency: string;
  description?: string | null;
  customerCollectionMode: string;
  prefillCustomer?: Record<string, unknown> | null;
  paymentId?: string | null;
  checkoutToken: string;
  status: string;
  expiresAt: Date | string;
  successUrl?: string | null;
  cancelUrl?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface RefundObject {
  id: string;
  paymentId: string;
  amount: number;
  feeRefunded: number;
  reason?: string;
  status: string;
  processedAt?: Date | string;
  createdAt: Date | string;
}

export interface WebhookLogDto {
  id: string;
  configId: string;
  paymentId?: string;
  outboxEventId?: string;
  requestId?: string;
  deliveryId: string;
  eventType: string;
  payload: Record<string, unknown>;
  requestHeaders?: Record<string, string>;
  responseStatus?: number;
  responseBody?: string;
  attempt: number;
  maxAttempts: number;
  nextRetryAt?: Date | string;
  deliveredAt?: Date | string;
  createdAt: Date | string;
}

export type PaymentTimelineEventType =
  | 'payment.created'
  | 'checkout.completed'
  | 'payment.confirmed'
  | 'payment.expired'
  | 'payment.failed'
  | 'payment.released'
  | 'payment.refunded'
  | 'receipt.issued'
  | 'transaction.recorded'
  | 'webhook.delivered'
  | 'webhook.failed'
  | 'webhook.pending';

export interface PaymentTimelineEvent {
  id: string;
  type: PaymentTimelineEventType;
  status: 'completed' | 'pending' | 'failed' | 'neutral';
  title: string;
  description?: string;
  occurredAt: Date | string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}

export interface GetPaymentTimelineResponseDto {
  payment: PaymentObject;
  relatedAttempts: PaymentObject[];
  checkoutSession?: CheckoutSessionObject | null;
  receipt?: ReceiptObject | null;
  refunds: RefundObject[];
  transactions: TransactionObject[];
  webhookLogs: WebhookLogDto[];
  timeline: PaymentTimelineEvent[];
}

export interface ListPaymentsResponseDto {
  payments: PaymentObject[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListPaymentsQueryDto {
  page?: number;
  limit?: number;
  status?: PaymentStatus;
  customerId?: string;
  externalId?: string;
  startDate?: string;
  endDate?: string;
}
