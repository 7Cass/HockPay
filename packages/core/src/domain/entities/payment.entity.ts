import {
  PaymentStatus,
  VALID_STATUS_TRANSITIONS,
  TERMINAL_STATUSES,
} from '../enums/payment-status.enum';
import { Environment } from '../value-objects/environment.vo';
import { InvalidPaymentStatusError } from '../errors/invalid-payment-status.error';
import { InvalidRefundAmountError } from '../errors/invalid-refund-amount.error';
import { InvalidPaymentAmountError } from '../errors/invalid-payment-amount.error';
import { InternalInvariantError } from '../errors/internal-invariant.error';
import { expectedReleaseDate } from '../policies/release-date.policy';
import { PixChargeObject } from './pix-charge.entity';
import { LineItemObject } from './line-item.entity';
import { CardBrand } from '../enums/card-brand.enum';
import type { PaymentDisputeSummary } from './dispute.entity';

/**
 * O que o Hockpay guarda do cartao: a Bandeira, o final e a validade. O numero
 * inteiro e o CVV nao tem para onde ir (ADR 0013).
 */
export interface PaymentCard {
  brand: CardBrand;
  last4: string;
  expMonth: number;
  expYear: number;
}

export enum PaymentMethod {
  PIX = 'PIX',
  CREDIT_CARD = 'CREDIT_CARD',
  BOLETO = 'BOLETO',
  DEBIT_CARD = 'DEBIT_CARD',
}

/**
 * Domain Entity: Payment
 *
 * Aggregate root representing a payment: a Pix charge, or a credit card
 * authorized on creation by the Test Card catalog (ADR 0013).
 * Contains business logic for status transitions and validation.
 */
export class Payment {
  private readonly _id: string;
  private readonly _storeId: string;
  private readonly _customerId?: string;
  private readonly _pixChargeId?: string;
  private _externalId?: string;
  private readonly _amount: number;
  private readonly _fee: number;
  private readonly _netAmount: number;
  private readonly _releaseDays?: number;
  private readonly _currency: string;
  private _description?: string;
  private readonly _payerName?: string;
  private readonly _payerDocument?: string;
  private readonly _payerEmail?: string;
  private _status: PaymentStatus;
  private readonly _environment: Environment;
  private readonly _paymentMethod: PaymentMethod;
  private readonly _paymentDetails?: Record<string, unknown>;
  private readonly _acquirerId?: string;
  private _totalRefunded: number;
  private readonly _pixCharge?: PixChargeObject;
  private readonly _items: LineItemObject[];
  private readonly _card?: PaymentCard;
  private readonly _checkoutSessionId?: string;
  private readonly _expiresAt?: Date;
  private _paidAt?: Date;
  private _expectedReleaseAt?: Date;
  private _releasedAt?: Date;
  private _failedReason?: string;
  private _failedAt?: Date;
  private readonly _metadata?: Record<string, unknown>;
  private _dispute?: PaymentDisputeSummary;
  private _disputeScheduledAt?: Date;
  private readonly _createdAt: Date;
  private _updatedAt: Date;

  private constructor(props: PaymentProps) {
    this._id = props.id;
    this._storeId = props.storeId;
    this._customerId = props.customerId;
    this._pixChargeId = props.pixChargeId;
    this._externalId = props.externalId;
    this._amount = props.amount;
    this._fee = props.fee;
    this._netAmount = props.netAmount;
    this._releaseDays = props.releaseDays ?? undefined;
    this._currency = props.currency ?? 'BRL';
    this._description = props.description;
    this._payerName = props.payerName;
    this._payerDocument = props.payerDocument;
    this._payerEmail = props.payerEmail;
    this._status = props.status;
    this._environment = props.environment ?? Environment.TEST;
    this._paymentMethod = props.paymentMethod ?? PaymentMethod.PIX;
    this._paymentDetails = props.paymentDetails;
    this._acquirerId = props.acquirerId;
    this._totalRefunded = props.totalRefunded ?? 0;
    this._pixCharge = props.pixCharge;
    this._items = props.items ?? [];
    this._card = props.card;
    this._checkoutSessionId = props.checkoutSessionId;
    this._expiresAt = props.expiresAt;
    this._paidAt = props.paidAt;
    this._expectedReleaseAt = props.expectedReleaseAt;
    this._releasedAt = props.releasedAt;
    this._failedReason = props.failedReason;
    this._failedAt = props.failedAt;
    this._metadata = props.metadata;
    this._dispute = props.dispute ?? undefined;
    this._disputeScheduledAt = props.disputeScheduledAt ?? undefined;
    this._createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  /**
   * Factory method to create a new Payment.
   * Use this when creating a brand new payment (not from persistence).
   */
  static create(props: CreatePaymentProps): Payment {
    assertPaymentAmounts(props.amount, props.fee, props.netAmount);

    return new Payment({
      id: crypto.randomUUID(),
      storeId: props.storeId,
      customerId: props.customerId,
      pixChargeId: props.pixChargeId,
      externalId: props.externalId,
      amount: props.amount,
      fee: props.fee,
      netAmount: props.netAmount,
      releaseDays: props.releaseDays,
      currency: props.currency ?? 'BRL',
      description: props.description,
      payerName: props.payerName,
      payerDocument: props.payerDocument,
      payerEmail: props.payerEmail,
      status: PaymentStatus.PENDING,
      environment: props.environment ?? Environment.TEST,
      paymentMethod: props.paymentMethod ?? PaymentMethod.PIX,
      paymentDetails: props.paymentDetails,
      acquirerId: props.acquirerId,
      totalRefunded: 0,
      pixCharge: props.pixCharge,
      items: props.items,
      card: props.card,
      checkoutSessionId: props.checkoutSessionId,
      expiresAt: props.expiresAt,
      metadata: props.metadata,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  /**
   * Factory method to reconstitute a Payment from persistence.
   * Use this when loading a payment from the database.
   */
  static reconstitute(props: PaymentProps): Payment {
    return new Payment(props);
  }

  // Getters

  get id(): string {
    return this._id;
  }

  get storeId(): string {
    return this._storeId;
  }

  get customerId(): string | undefined {
    return this._customerId;
  }

  get pixChargeId(): string | undefined {
    return this._pixChargeId;
  }

  get externalId(): string | undefined {
    return this._externalId;
  }

  get amount(): number {
    return this._amount;
  }

  get fee(): number {
    return this._fee;
  }

  get netAmount(): number {
    return this._netAmount;
  }

  /**
   * The store's Prazo de liberacao when this payment was born, in days. Fixed
   * here like `fee`, so a later change of the condition never reaches it.
   * Internal: the API and the events do not carry it. Absent only on payments
   * that were already over when the column arrived.
   */
  get releaseDays(): number | undefined {
    return this._releaseDays;
  }

  get currency(): string {
    return this._currency;
  }

  get description(): string | undefined {
    return this._description;
  }

  get payerName(): string | undefined {
    return this._payerName;
  }

  get payerDocument(): string | undefined {
    return this._payerDocument;
  }

  get payerEmail(): string | undefined {
    return this._payerEmail;
  }

  get status(): PaymentStatus {
    return this._status;
  }

  get environment(): Environment {
    return this._environment;
  }

  get paymentMethod(): PaymentMethod {
    return this._paymentMethod;
  }

  get paymentDetails(): Record<string, unknown> | undefined {
    return this._paymentDetails;
  }

  get acquirerId(): string | undefined {
    return this._acquirerId;
  }

  get totalRefunded(): number {
    return this._totalRefunded;
  }

  get pixCharge(): PixChargeObject | undefined {
    return this._pixCharge;
  }

  get items(): LineItemObject[] {
    return this._items;
  }

  /** Bandeira, final e validade; so num pagamento de cartao. */
  get card(): PaymentCard | undefined {
    return this._card;
  }

  /** A checkout session que originou o pagamento, quando veio do checkout hospedado. */
  get checkoutSessionId(): string | undefined {
    return this._checkoutSessionId;
  }

  /** Pagamento sem prazo (cartao) nao expira. */
  get expiresAt(): Date | undefined {
    return this._expiresAt;
  }

  get paidAt(): Date | undefined {
    return this._paidAt;
  }

  /**
   * When the Liberacao is expected, set by `confirm()` and never changed after
   * that. `releasedAt` says when it actually happened.
   */
  get expectedReleaseAt(): Date | undefined {
    return this._expectedReleaseAt;
  }

  get releasedAt(): Date | undefined {
    return this._releasedAt;
  }

  get failedReason(): string | undefined {
    return this._failedReason;
  }

  get failedAt(): Date | undefined {
    return this._failedAt;
  }

  get metadata(): Record<string, unknown> | undefined {
    return this._metadata;
  }

  /**
   * The Disputa of this payment, as a summary, when there is one. Read from
   * the Disputa; the payment's own status never changes because of it.
   */
  get dispute(): PaymentDisputeSummary | undefined {
    return this._dispute;
  }

  /**
   * When the Cartao de teste that contests opens this payment's Disputa. Set
   * on approval, cleared by the worker when it acts on it; absent on every
   * other payment. Internal: the API and the events do not carry it.
   */
  get disputeScheduledAt(): Date | undefined {
    return this._disputeScheduledAt;
  }

  get createdAt(): Date {
    return this._createdAt;
  }

  get updatedAt(): Date {
    return this._updatedAt;
  }

  // Status checks

  /**
   * Check if payment is in PENDING status.
   */
  isPending(): boolean {
    return this._status === PaymentStatus.PENDING;
  }

  /**
   * Check if payment is in CONFIRMED status.
   */
  isConfirmed(): boolean {
    return this._status === PaymentStatus.CONFIRMED;
  }

  isReleased(): boolean {
    return this._status === PaymentStatus.RELEASED;
  }

  /**
   * Check if payment is in a terminal state (no further transitions possible).
   */
  isTerminal(): boolean {
    return TERMINAL_STATUSES.has(this._status);
  }

  /**
   * Check if payment has expired (past expiresAt) while still pending.
   * This is used for lazy expiration checks.
   */
  hasExpired(): boolean {
    return (
      this._status === PaymentStatus.PENDING &&
      this._expiresAt !== undefined &&
      new Date() > this._expiresAt
    );
  }

  /**
   * Cartao e decidido na autorizacao, quando nasce: nao passa pelas
   * simulacoes de confirmar, falhar ou expirar.
   */
  isCard(): boolean {
    return this._paymentMethod === PaymentMethod.CREDIT_CARD;
  }

  // Business methods

  /**
   * Point the payment at its Disputa, after the Disputa opened or moved in
   * the same transaction, so the response and the events carry the summary.
   */
  attachDispute(summary: PaymentDisputeSummary): void {
    this._dispute = { ...summary };
  }

  /**
   * Schedule the issuer's Disputa `delayMs` after the approval. Only the
   * Cartao de teste that contests calls it, right after `confirm()`.
   */
  scheduleDispute(delayMs: number): void {
    if (!this._paidAt) {
      throw new InvalidPaymentStatusError(this._status, PaymentStatus.CONFIRMED);
    }
    this._disputeScheduledAt = new Date(this._paidAt.getTime() + delayMs);
    this._updatedAt = new Date();
  }

  /** The scheduled Disputa is due: the marker is set and its time has come. */
  isDisputeDue(now: Date): boolean {
    return (
      this._disputeScheduledAt !== undefined && this._disputeScheduledAt.getTime() <= now.getTime()
    );
  }

  /** The worker acted on the marker: it opened the Disputa, or there was none to open. */
  clearScheduledDispute(): void {
    this._disputeScheduledAt = undefined;
    this._updatedAt = new Date();
  }

  /**
   * Confirm the payment (PENDING → CONFIRMED).
   * Called when the customer successfully pays the Pix QR code.
   *
   * It also fixes the expected date of the Liberacao, from the Prazo de
   * liberacao the payment was born with. Without one the payment would never be
   * released, so it refuses instead of confirming.
   */
  confirm(): void {
    this.validateTransition(PaymentStatus.CONFIRMED);
    if (this._releaseDays === undefined) {
      throw new InternalInvariantError(`Payment ${this._id} has no releaseDays to confirm with`);
    }

    this._status = PaymentStatus.CONFIRMED;
    this._paidAt = new Date();
    this._expectedReleaseAt = expectedReleaseDate(this._paidAt, this._releaseDays);
    this._updatedAt = new Date();
  }

  /**
   * Expire the payment (PENDING → EXPIRED).
   * Called when the payment expires before being paid.
   */
  expire(): void {
    this.validateTransition(PaymentStatus.EXPIRED);

    this._status = PaymentStatus.EXPIRED;
    this._updatedAt = new Date();
  }

  /**
   * Fail the payment (PENDING → FAILED).
   * Called when the payment fails for any reason.
   */
  fail(reason: string): void {
    this.validateTransition(PaymentStatus.FAILED);

    this._status = PaymentStatus.FAILED;
    this._failedReason = reason;
    this._failedAt = new Date();
    this._updatedAt = this._failedAt;
  }

  /**
   * Release the payment (CONFIRMED → RELEASED).
   * Called when funds are released to the merchant's account.
   */
  release(): void {
    this.validateTransition(PaymentStatus.RELEASED);

    this._status = PaymentStatus.RELEASED;
    this._releasedAt = new Date();
    this._updatedAt = new Date();
  }

  /**
   * Refund the payment (CONFIRMED/RELEASED → REFUNDED).
   * Called when a refund is processed.
   */
  refund(): void {
    this.validateTransition(PaymentStatus.REFUNDED);

    this._status = PaymentStatus.REFUNDED;
    this._updatedAt = new Date();
  }

  /**
   * Add a partial refund amount to the total refunded.
   * If totalRefunded >= amount, the payment status changes to REFUNDED.
   */
  addRefund(amount: number): void {
    if (amount <= 0) {
      throw new InvalidRefundAmountError('Refund amount must be positive');
    }
    if (this._totalRefunded + amount > this._amount) {
      throw new InvalidRefundAmountError('Refund amount exceeds payment amount');
    }

    this._totalRefunded += amount;
    this._updatedAt = new Date();

    if (this._totalRefunded >= this._amount) {
      this.refund();
    }
  }

  /**
   * Validate if a status transition is allowed.
   * Throws InvalidPaymentStatusError if not valid.
   */
  private validateTransition(targetStatus: PaymentStatus): void {
    const allowedTransitions = VALID_STATUS_TRANSITIONS[this._status];
    if (!allowedTransitions.includes(targetStatus)) {
      throw new InvalidPaymentStatusError(this._status, targetStatus);
    }
  }

  /**
   * Convert to plain object (useful for serialization).
   */
  toObject(): PaymentObject {
    return {
      id: this._id,
      storeId: this._storeId,
      customerId: this._customerId,
      pixChargeId: this._pixChargeId,
      externalId: this._externalId,
      amount: this._amount,
      fee: this._fee,
      netAmount: this._netAmount,
      currency: this._currency,
      description: this._description,
      payerName: this._payerName,
      payerDocument: this._payerDocument,
      payerEmail: this._payerEmail,
      status: this._status,
      environment: this._environment,
      paymentMethod: this._paymentMethod,
      paymentDetails: this._paymentDetails,
      acquirerId: this._acquirerId,
      totalRefunded: this._totalRefunded,
      pixCharge: this._pixCharge,
      items: this._items,
      card: this._card,
      checkoutSessionId: this._checkoutSessionId,
      expiresAt: this._expiresAt,
      paidAt: this._paidAt,
      expectedReleaseAt: this._expectedReleaseAt,
      releasedAt: this._releasedAt,
      failedReason: this._failedReason,
      failedAt: this._failedAt,
      metadata: this._metadata,
      dispute: this._dispute ? { ...this._dispute } : null,
      createdAt: this._createdAt,
      updatedAt: this._updatedAt,
    };
  }
}

function assertPaymentAmounts(amount: number, fee: number, netAmount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new InvalidPaymentAmountError('Amount must be a positive integer in cents', amount);
  }
  if (!Number.isInteger(fee) || fee < 0) {
    throw new InvalidPaymentAmountError('Fee must be a non-negative integer in cents', fee);
  }
  if (!Number.isInteger(netAmount) || netAmount <= 0) {
    throw new InvalidPaymentAmountError(
      'Net amount must be a positive integer in cents',
      netAmount,
    );
  }
  if (amount !== fee + netAmount) {
    throw new InvalidPaymentAmountError('Amount must equal fee plus net amount', amount);
  }
}

/**
 * Properties needed to create a new Payment.
 */
export interface CreatePaymentProps {
  storeId: string;
  customerId?: string;
  pixChargeId?: string;
  externalId?: string;
  amount: number;
  fee: number;
  netAmount: number;
  /** The store's Prazo de liberacao at this moment, in days. */
  releaseDays: number;
  currency?: string;
  description?: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  environment?: Environment;
  paymentMethod?: PaymentMethod;
  paymentDetails?: Record<string, unknown>;
  acquirerId?: string;
  pixCharge?: PixChargeObject;
  items?: LineItemObject[];
  card?: PaymentCard;
  /**
   * A checkout session que originou o pagamento. Toda tentativa do checkout
   * hospedado fica ligada a ela, inclusive o cartao recusado, que nao fecha
   * a sessao.
   */
  checkoutSessionId?: string;
  expiresAt?: Date;
  metadata?: Record<string, unknown>;
}

/**
 * All properties of a Payment (for reconstitution from persistence).
 */
export interface PaymentProps {
  id: string;
  storeId: string;
  customerId?: string;
  pixChargeId?: string;
  externalId?: string;
  amount: number;
  fee: number;
  netAmount: number;
  /** Null on payments that were already over when the column arrived. */
  releaseDays?: number | null;
  currency: string;
  description?: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  status: PaymentStatus;
  environment?: Environment;
  paymentMethod?: PaymentMethod;
  paymentDetails?: Record<string, unknown>;
  acquirerId?: string;
  totalRefunded?: number;
  pixCharge?: PixChargeObject;
  items?: LineItemObject[];
  card?: PaymentCard;
  /**
   * A checkout session que originou o pagamento. Toda tentativa do checkout
   * hospedado fica ligada a ela, inclusive o cartao recusado, que nao fecha
   * a sessao.
   */
  checkoutSessionId?: string;
  expiresAt?: Date;
  paidAt?: Date;
  expectedReleaseAt?: Date;
  releasedAt?: Date;
  failedReason?: string;
  failedAt?: Date;
  metadata?: Record<string, unknown>;
  /** The Disputa summary, read with the payment. */
  dispute?: PaymentDisputeSummary | null;
  /** When the scheduled Disputa opens; null when there is none. */
  disputeScheduledAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Simplified object representation of a Payment (for serialization).
 */
export interface PaymentObject {
  id: string;
  storeId: string;
  customerId?: string;
  pixChargeId?: string;
  externalId?: string;
  amount: number;
  fee: number;
  netAmount: number;
  currency: string;
  description?: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  status: PaymentStatus;
  environment: Environment;
  paymentMethod: PaymentMethod;
  paymentDetails?: Record<string, unknown>;
  acquirerId?: string;
  totalRefunded: number;
  pixCharge?: PixChargeObject;
  items?: LineItemObject[];
  card?: PaymentCard;
  /**
   * A checkout session que originou o pagamento. Toda tentativa do checkout
   * hospedado fica ligada a ela, inclusive o cartao recusado, que nao fecha
   * a sessao.
   */
  checkoutSessionId?: string;
  expiresAt?: Date;
  paidAt?: Date;
  /** When the Liberacao is expected; absent until the confirmation. */
  expectedReleaseAt?: Date;
  releasedAt?: Date;
  failedReason?: string;
  failedAt?: Date;
  metadata?: Record<string, unknown>;
  /**
   * `dispute { id, status, reason, amount }` when the payment has a Disputa,
   * `null` when it does not. Always set by `toObject`; optional so that
   * hand-written payloads (event examples) need not spell it.
   */
  dispute?: PaymentDisputeSummary | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Um cartao recusado na autorizacao: o `failedReason` dele e um motivo de
 * Recusa, e nao o texto livre de uma falha simulada de Pix. A Recusa nao fecha
 * a checkout session; o comprador tenta de novo.
 */
export function isCardDecline(payment: Pick<PaymentObject, 'paymentMethod' | 'status'>): boolean {
  return (
    payment.paymentMethod === PaymentMethod.CREDIT_CARD && payment.status === PaymentStatus.FAILED
  );
}
