import { DisputeNotOpenError } from '../errors/dispute-not-open.error';
import { InvalidDisputeEvidenceError } from '../errors/invalid-dispute-evidence.error';
import { InvalidDisputeReasonError } from '../errors/invalid-dispute-reason.error';
import { InvalidDisputeTransitionError } from '../errors/invalid-dispute-transition.error';
import { Environment } from '../value-objects/environment.vo';

/**
 * Where a Disputa stands (docs/adr/0015).
 *
 * OPEN -> UNDER_REVIEW -> WON | LOST. An OPEN Disputa may also close straight
 * to LOST at its deadline, or to WON | LOST by the TEST simulation. WON and
 * LOST are final.
 */
export const DISPUTE_STATUS = {
  OPEN: 'OPEN',
  UNDER_REVIEW: 'UNDER_REVIEW',
  WON: 'WON',
  LOST: 'LOST',
} as const;

export type DisputeStatus = (typeof DISPUTE_STATUS)[keyof typeof DISPUTE_STATUS];

/**
 * The Motivo da Disputa: a closed set of codes, stored as is. Whoever shows
 * it to the merchant translates it.
 */
export const DISPUTE_REASONS = [
  'fraudulent',
  'product_not_received',
  'product_unacceptable',
  'duplicate',
] as const;

export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const DEFAULT_DISPUTE_REASON: DisputeReason = 'fraudulent';

export function isDisputeReason(value: unknown): value is DisputeReason {
  return typeof value === 'string' && (DISPUTE_REASONS as readonly string[]).includes(value);
}

/**
 * The Tarifa de Disputa, in cents. A constant, outside the store's commercial
 * terms (docs/adr/0008): it is charged when the Disputa opens and never comes
 * back, won or lost.
 */
export const DISPUTE_FEE = 1500;

/** The Prazo de resposta: calendar days from the opening. */
export const DISPUTE_RESPONSE_DAYS = 7;

/**
 * The reason the system records when it loses an OPEN Disputa at its
 * deadline, for the desk detail and the trail. Data, so in Portuguese like
 * the desk's own reasons.
 */
export const DISPUTE_DEADLINE_REASON = 'Prazo de resposta vencido sem Evidencia';

/** Longest Evidencia text the merchant may send. */
export const DISPUTE_EVIDENCE_TEXT_MAX = 2000;

/** Who closed a Disputa. */
export const DISPUTE_DECIDER = {
  OPERATOR: 'OPERATOR',
  SYSTEM: 'SYSTEM',
  SIMULATION: 'SIMULATION',
} as const;

export type DisputeDecider = (typeof DISPUTE_DECIDER)[keyof typeof DISPUTE_DECIDER];

export type DisputeOutcome = typeof DISPUTE_STATUS.WON | typeof DISPUTE_STATUS.LOST;

/** The Evidencia: sent once, read-only afterwards. */
export interface DisputeEvidence {
  text: string;
  trackingCode: string | null;
  deliveredAt: Date | null;
  orderUrl: string | null;
  submittedAt: Date;
}

export interface DisputeEvidenceInput {
  text: string;
  trackingCode?: string | null;
  deliveredAt?: Date | null;
  orderUrl?: string | null;
}

/** How a Disputa was closed. */
export interface DisputeDecision {
  by: DisputeDecider;
  /** The operator who decided; null for the system and the simulation. */
  operatorId: string | null;
  reason: string | null;
  decidedAt: Date;
}

export interface DisputeDecisionInput {
  by: DisputeDecider;
  operatorId?: string | null;
  reason?: string | null;
  decidedAt?: Date;
}

/**
 * Domain Entity: Disputa
 *
 * The issuer contesting an approved card payment, released or not. One per payment. It holds
 * the gross amount not yet refunded and charges the Tarifa de Disputa when it
 * opens; the money moves in the use cases, the transitions live here. Any move
 * the lifecycle does not allow is a domain error (409).
 */
export class Dispute {
  private readonly _id: string;
  private readonly _storeId: string;
  private readonly _environment: Environment;
  private readonly _paymentId: string;
  private _status: DisputeStatus;
  private readonly _reason: DisputeReason;
  private readonly _amount: number;
  private readonly _fee: number;
  private readonly _currency: string;
  private readonly _respondBy: Date;
  private _evidence: DisputeEvidence | null;
  private _decision: DisputeDecision | null;
  private readonly _openedAt: Date;
  private _closedAt: Date | null;
  private _updatedAt: Date;

  private constructor(props: DisputeProps) {
    this._id = props.id;
    this._storeId = props.storeId;
    this._environment = props.environment;
    this._paymentId = props.paymentId;
    this._status = props.status;
    this._reason = props.reason;
    this._amount = props.amount;
    this._fee = props.fee;
    this._currency = props.currency ?? 'BRL';
    this._respondBy = props.respondBy;
    this._evidence = props.evidence ?? null;
    this._decision = props.decision ?? null;
    this._openedAt = props.openedAt;
    this._closedAt = props.closedAt ?? null;
    this._updatedAt = props.updatedAt;
  }

  /**
   * Open a Disputa: OPEN, with the Tarifa de Disputa and the Prazo de
   * resposta (opening + 7 calendar days).
   */
  static open(props: OpenDisputeProps): Dispute {
    const reason = props.reason ?? DEFAULT_DISPUTE_REASON;
    if (!isDisputeReason(reason)) {
      throw new InvalidDisputeReasonError(String(reason));
    }
    const openedAt = props.openedAt ?? new Date();
    return new Dispute({
      id: crypto.randomUUID(),
      storeId: props.storeId,
      environment: props.environment,
      paymentId: props.paymentId,
      status: DISPUTE_STATUS.OPEN,
      reason,
      amount: props.amount,
      fee: DISPUTE_FEE,
      currency: props.currency ?? 'BRL',
      respondBy: new Date(openedAt.getTime() + DISPUTE_RESPONSE_DAYS * 24 * 60 * 60 * 1000),
      evidence: null,
      decision: null,
      openedAt,
      closedAt: null,
      updatedAt: openedAt,
    });
  }

  static reconstitute(props: DisputeProps): Dispute {
    return new Dispute(props);
  }

  /**
   * The merchant's one answer: OPEN -> UNDER_REVIEW, before the Prazo de
   * resposta. Anything but OPEN, or an OPEN one past its deadline (lost, even
   * if the worker has not closed it yet), is `DISPUTE_NOT_OPEN`.
   */
  submitEvidence(input: DisputeEvidenceInput, at: Date = new Date()): void {
    if (this._status !== DISPUTE_STATUS.OPEN) {
      throw new DisputeNotOpenError(this._id, this._status);
    }
    if (this.isOverdue(at)) {
      throw new DisputeNotOpenError(this._id, this._status, this._respondBy);
    }
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (text.length < 1 || text.length > DISPUTE_EVIDENCE_TEXT_MAX) {
      throw new InvalidDisputeEvidenceError(
        `Evidence text must have 1 to ${DISPUTE_EVIDENCE_TEXT_MAX} characters`,
      );
    }
    this._evidence = {
      text,
      trackingCode: input.trackingCode ?? null,
      deliveredAt: input.deliveredAt ?? null,
      orderUrl: input.orderUrl ?? null,
      submittedAt: at,
    };
    this._status = DISPUTE_STATUS.UNDER_REVIEW;
    this._updatedAt = at;
  }

  /**
   * Close the Disputa as WON or LOST. Only an OPEN or UNDER_REVIEW one
   * closes; a closed one refuses a second outcome.
   */
  close(outcome: DisputeOutcome, decision: DisputeDecisionInput): void {
    if (!this.isActive()) {
      throw new InvalidDisputeTransitionError(this._id, this._status, outcome);
    }
    const decidedAt = decision.decidedAt ?? new Date();
    this._status = outcome;
    this._decision = {
      by: decision.by,
      operatorId: decision.operatorId ?? null,
      reason: decision.reason ?? null,
      decidedAt,
    };
    this._closedAt = decidedAt;
    this._updatedAt = decidedAt;
  }

  /**
   * OPEN with the Prazo de resposta gone: the merchant never answered, and
   * the Disputa is lost. An UNDER_REVIEW one waits for the desk instead.
   */
  isOverdue(now: Date): boolean {
    return this._status === DISPUTE_STATUS.OPEN && this._respondBy.getTime() <= now.getTime();
  }

  /** OPEN or UNDER_REVIEW: the money is held and the payment cannot be refunded. */
  isActive(): boolean {
    return this._status === DISPUTE_STATUS.OPEN || this._status === DISPUTE_STATUS.UNDER_REVIEW;
  }

  get id(): string {
    return this._id;
  }

  get storeId(): string {
    return this._storeId;
  }

  get environment(): Environment {
    return this._environment;
  }

  get paymentId(): string {
    return this._paymentId;
  }

  get status(): DisputeStatus {
    return this._status;
  }

  get reason(): DisputeReason {
    return this._reason;
  }

  get amount(): number {
    return this._amount;
  }

  get fee(): number {
    return this._fee;
  }

  get currency(): string {
    return this._currency;
  }

  get respondBy(): Date {
    return this._respondBy;
  }

  get evidence(): DisputeEvidence | null {
    return this._evidence;
  }

  get decision(): DisputeDecision | null {
    return this._decision;
  }

  get openedAt(): Date {
    return this._openedAt;
  }

  get closedAt(): Date | null {
    return this._closedAt;
  }

  get updatedAt(): Date {
    return this._updatedAt;
  }

  /** What the payment carries about its Disputa. */
  toSummary(): PaymentDisputeSummary {
    return { id: this._id, status: this._status, reason: this._reason, amount: this._amount };
  }

  toObject(): DisputeObject {
    return {
      id: this._id,
      storeId: this._storeId,
      environment: this._environment,
      paymentId: this._paymentId,
      status: this._status,
      reason: this._reason,
      amount: this._amount,
      fee: this._fee,
      currency: this._currency,
      respondBy: this._respondBy,
      evidence: this._evidence ? { ...this._evidence } : null,
      decision: this._decision ? { ...this._decision } : null,
      openedAt: this._openedAt,
      closedAt: this._closedAt,
      updatedAt: this._updatedAt,
    };
  }
}

/** The Disputa as the payment shows it: `dispute { id, status, reason, amount }`. */
export interface PaymentDisputeSummary {
  id: string;
  status: DisputeStatus;
  reason: DisputeReason;
  amount: number;
}

export interface OpenDisputeProps {
  storeId: string;
  environment: Environment;
  paymentId: string;
  amount: number;
  /** Defaults to `fraudulent`. */
  reason?: string;
  currency?: string;
  /** Defaults to now. */
  openedAt?: Date;
}

export interface DisputeProps {
  id: string;
  storeId: string;
  environment: Environment;
  paymentId: string;
  status: DisputeStatus;
  reason: DisputeReason;
  amount: number;
  fee: number;
  currency?: string;
  respondBy: Date;
  evidence?: DisputeEvidence | null;
  decision?: DisputeDecision | null;
  openedAt: Date;
  closedAt?: Date | null;
  updatedAt: Date;
}

export interface DisputeObject {
  id: string;
  storeId: string;
  environment: Environment;
  paymentId: string;
  status: DisputeStatus;
  reason: DisputeReason;
  amount: number;
  fee: number;
  currency: string;
  respondBy: Date;
  evidence: DisputeEvidence | null;
  decision: DisputeDecision | null;
  openedAt: Date;
  closedAt: Date | null;
  updatedAt: Date;
}
