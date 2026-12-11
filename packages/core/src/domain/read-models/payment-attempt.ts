import { PaymentObject } from '../entities/payment.entity';

/**
 * What an attempt knows about itself beyond the snapshot: the link and origin
 * read from its metadata, and its position among the attempts that share the
 * same PixCharge. Derived, never persisted; `enrichPaymentAttempts` computes it.
 */
export interface PaymentAttemptContext {
  paymentLinkId?: string;
  paymentOrigin?: string;
  attemptNumber?: number;
  attemptCount?: number;
  isLatestAttempt?: boolean;
}

/** Read model of an attempt: the snapshot plus its attempt context. */
export type PaymentAttemptView = PaymentObject & PaymentAttemptContext;
