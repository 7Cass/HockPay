import { PaymentStatus, PaymentMethod } from '@hockpay/core';
import type {
  PaymentCard,
  PaymentDisputeSummary,
  CheckoutSessionObject,
  PaymentTimelineEvent,
  ReceiptObject,
  RefundObject,
  TransactionObject,
  LineItemObject,
} from '@hockpay/core';
import type { WebhookLogDto } from '../../webhook/dtos/webhook-response.dto';

/**
 * Response DTO for payment data.
 */
export class PaymentResponseDto {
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
  environment: string;
  paymentMethod: PaymentMethod;
  /** So no cartao: Bandeira, final e validade. Nunca o numero nem o CVV. */
  card?: PaymentCard;
  paymentDetails?: Record<string, unknown>;
  acquirerId?: string;
  totalRefunded: number;
  items?: LineItemObject[];
  pixChargeId?: string;
  pixCharge?: {
    id: string;
    status: string;
    pixQrCode: string;
    pixCopyPaste: string;
    pixTxId: string;
    expiresAt?: Date | null;
  };
  checkoutUrl?: string;
  /** Ausente no cartao, que nasce decidido e nao expira. */
  expiresAt?: Date;
  paidAt?: Date;
  /** Quando a Liberacao esta prevista; ausente ate a confirmacao. */
  expectedReleaseAt?: Date;
  releasedAt?: Date;
  /** No cartao recusado, o motivo da Recusa (`insufficient_funds`...). */
  failedReason?: string;
  failedAt?: Date;
  /** A Disputa do pagamento, ou nulo: o status do pagamento nao muda com ela. */
  dispute?: PaymentDisputeSummary | null;
  /**
   * A checkout session que originou o pagamento. Toda tentativa do checkout
   * hospedado traz, inclusive o cartao recusado, que nao fecha a sessao.
   */
  checkoutSessionId?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Response DTO for create payment endpoint.
 */
export class CreatePaymentResponseDto {
  payment: PaymentResponseDto;
  customerCreated: boolean;
}

/**
 * Response DTO for get payment endpoint.
 */
export class GetPaymentResponseDto {
  payment: PaymentResponseDto;
}

/**
 * Response DTO for payment timeline endpoint.
 */
export class GetPaymentTimelineResponseDto {
  payment: PaymentResponseDto;
  relatedAttempts: PaymentResponseDto[];
  checkoutSession?: CheckoutSessionObject | null;
  receipt?: ReceiptObject | null;
  refunds: RefundObject[];
  transactions: TransactionObject[];
  webhookLogs: WebhookLogDto[];
  timeline: PaymentTimelineEvent[];
}
