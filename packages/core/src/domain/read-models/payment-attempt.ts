import { PaymentObject } from '../entities/payment.entity';

/**
 * O que uma tentativa sabe de si alem do snapshot: o link e a origem lidos do
 * metadata, e a posicao entre as tentativas que dividem a mesma PixCharge.
 * Derivado, nunca persistido; quem calcula e `enrichPaymentAttempts`.
 */
export interface PaymentAttemptContext {
  paymentLinkId?: string;
  paymentOrigin?: string;
  attemptNumber?: number;
  attemptCount?: number;
  isLatestAttempt?: boolean;
}

/** Read model de uma tentativa: o snapshot com o contexto de tentativa. */
export type PaymentAttemptView = PaymentObject & PaymentAttemptContext;
