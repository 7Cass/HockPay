import { PaymentCard, PaymentMethod, PaymentObject } from '../../domain/entities/payment.entity';
import { CardDeclineReason, isCardDeclineReason } from '../../domain/constants/test-cards';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { PixChargeObject, PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { PublicLineItem, toPublicLineItem } from '../../domain/entities/line-item.entity';
import { Environment } from '../../domain/value-objects/environment.vo';

/**
 * Pix charge as exposed on public (unauthenticated) surfaces. Only what the
 * buyer needs to pay it.
 */
export interface PublicPixCharge {
  id: string;
  amount: number;
  currency: string;
  status: PixChargeStatus;
  pixQrCode: string;
  pixCopyPaste: string;
  pixTxId: string;
  expiresAt: Date | null;
  paidAt?: Date;
}

/**
 * Payment as exposed on public (unauthenticated) surfaces: hosted checkout,
 * the public Payment Link page and the checkout dev simulation.
 *
 * It is an allowlist, not a `PaymentObject` minus a few keys. Whoever holds a
 * public token -- a Payment Link is made to be posted publicly -- must not
 * read the payer's document, name or e-mail, the merchant's fee and net
 * amount, the metadata (which carries `internalReference`) or the store's
 * internal ids. A field added to `PaymentObject` stays private until it is
 * named here.
 */
export interface PublicPayment {
  id: string;
  amount: number;
  currency: string;
  description?: string;
  items: PublicLineItem[];
  status: PaymentStatus;
  environment: Environment;
  paymentMethod: PaymentMethod;
  /** So no cartao: Bandeira, final e validade. Nunca o numero nem o CVV. */
  card?: PaymentCard;
  /**
   * So no cartao recusado: o codigo da Recusa, que o checkout traduz para o
   * comprador. O `failedReason` do Pix e texto do lojista e continua privado.
   */
  declineReason?: CardDeclineReason;
  pixCharge?: PublicPixCharge;
  /** Ausente no cartao, que nasce decidido e nao expira. */
  expiresAt?: Date;
  paidAt?: Date;
  createdAt: Date;
}

export function toPublicPixCharge(pixCharge: PixChargeObject): PublicPixCharge {
  return {
    id: pixCharge.id,
    amount: pixCharge.amount,
    currency: pixCharge.currency,
    status: pixCharge.status,
    pixQrCode: pixCharge.pixQrCode,
    pixCopyPaste: pixCharge.pixCopyPaste,
    pixTxId: pixCharge.pixTxId,
    expiresAt: pixCharge.expiresAt ?? null,
    paidAt: pixCharge.paidAt,
  };
}

export function toPublicPayment(payment: PaymentObject): PublicPayment {
  return {
    id: payment.id,
    amount: payment.amount,
    currency: payment.currency,
    description: payment.description,
    items: (payment.items ?? []).map(toPublicLineItem),
    status: payment.status,
    environment: payment.environment,
    paymentMethod: payment.paymentMethod,
    ...(payment.card ? { card: { ...payment.card } } : {}),
    ...(payment.paymentMethod === PaymentMethod.CREDIT_CARD &&
    payment.status === PaymentStatus.FAILED &&
    isCardDeclineReason(payment.failedReason)
      ? { declineReason: payment.failedReason }
      : {}),
    pixCharge: payment.pixCharge ? toPublicPixCharge(payment.pixCharge) : undefined,
    expiresAt: payment.expiresAt,
    paidAt: payment.paidAt,
    createdAt: payment.createdAt,
  };
}
