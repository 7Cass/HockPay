import { InvalidSuspicionTransitionError } from '../errors/invalid-suspicion-transition.error';

/**
 * Kinds of Suspicion the risk engine raises.
 *
 * A closed set, like the trail's actions: each kind is a rule, and a free-text
 * kind would be a rule nobody wrote. The kinds are independent (docs/adr/0012):
 * each has at most one open Suspicion per store, its own window cut, and the
 * same movement may raise one of each. The type also says the unit of the
 * evidence: cents for VOLUME (money paid in the window) and ATYPICAL_AMOUNT
 * (the largest payment against the average ticket), hundredths of a payment
 * for RAPID_PAYMENTS (payments created in the window), basis points for
 * DECLINE_RATE (the share of LIVE card attempts declined in the window) and
 * DISPUTE_RATE (LIVE Disputas opened in the window over the LIVE cards approved
 * in 30 days, docs/adr/0017).
 */
export const SUSPICION_TYPE = {
  VOLUME: 'VOLUME',
  ATYPICAL_AMOUNT: 'ATYPICAL_AMOUNT',
  RAPID_PAYMENTS: 'RAPID_PAYMENTS',
  DECLINE_RATE: 'DECLINE_RATE',
  DISPUTE_RATE: 'DISPUTE_RATE',
} as const;

export type SuspicionType = (typeof SUSPICION_TYPE)[keyof typeof SUSPICION_TYPE];

/**
 * Where a Suspicion stands. It is raised OPEN and stays open until an operator
 * confirms or dismisses it -- even if the store loses LIVE in the meantime.
 */
export const SUSPICION_STATUS = {
  OPEN: 'OPEN',
  CONFIRMED: 'CONFIRMED',
  DISMISSED: 'DISMISSED',
} as const;

export type SuspicionStatus = (typeof SUSPICION_STATUS)[keyof typeof SUSPICION_STATUS];

/**
 * The two statuses out of OPEN, where the operator's verdict lands. Resolving
 * is final: there is no way back.
 */
export type ResolvedSuspicionStatus =
  typeof SUSPICION_STATUS.CONFIRMED | typeof SUSPICION_STATUS.DISMISSED;

/**
 * Which term of the threshold won: the store's own average (times k) or the
 * fixed floor of the type.
 */
export const SUSPICION_REFERENCE = {
  STORE_AVERAGE: 'STORE_AVERAGE',
  FLOOR: 'FLOOR',
} as const;

export type SuspicionReference = (typeof SUSPICION_REFERENCE)[keyof typeof SUSPICION_REFERENCE];

/**
 * What the engine saw when it raised a Suspicion, frozen at that moment.
 *
 * The same shape for every type (docs/adr/0012). The four numbers are integers
 * in the unit of the type, one unit for the whole row: cents (docs/adr/0010)
 * for VOLUME and ATYPICAL_AMOUNT, hundredths of a payment for RAPID_PAYMENTS
 * (2000 is 20 payments), basis points for DECLINE_RATE (7000 is 70%) and
 * DISPUTE_RATE. The payments are kept by id only: a refund that comes later changes the
 * payment, not this evidence.
 */
export interface SuspicionEvidence {
  /**
   * What the type measures in the window: the sum paid (VOLUME), the largest
   * payment paid (ATYPICAL_AMOUNT), 100 x the payments created
   * (RAPID_PAYMENTS), 10000 x the share of card attempts declined
   * (DECLINE_RATE), 10000 x the Disputas opened over the sales, at most 10000
   * (DISPUTE_RATE).
   */
  measure: number;
  /**
   * The Media da loja: the store's own average over the 30 days before the
   * window, rounded down: per hour (VOLUME), per payment (ATYPICAL_AMOUNT),
   * per 10 minutes (RAPID_PAYMENTS), the decline rate (DECLINE_RATE; 0 when
   * the history has fewer than 10 attempts), the dispute rate (DISPUTE_RATE,
   * for reading only: it never raises the threshold).
   */
  storeAverage: number;
  floor: number;
  /**
   * `max(ceil(k x unrounded average), floor)`, so it can be a few units above
   * `k x storeAverage` (risk-rule.policy.ts).
   */
  threshold: number;
  reference: SuspicionReference;
  windowStart: Date;
  windowEnd: Date;
  /**
   * The payments behind the measure: every one paid in the window (VOLUME),
   * every one paid in the window at or above the threshold (ATYPICAL_AMOUNT),
   * every one created in the window, in any status (RAPID_PAYMENTS), every
   * card declined in the window (DECLINE_RATE), every one with a Disputa
   * opened in the window (DISPUTE_RATE).
   */
  paymentIds: string[];
  /**
   * What the measure was divided by: the LIVE cards created in the window
   * (DECLINE_RATE), the LIVE cards approved in the 30 days up to the sweep
   * (DISPUTE_RATE). `null` in every other type, whose measure stands
   * on its own (docs/adr/0014).
   */
  sampleSize: number | null;
}

/**
 * Domain Entity: Suspicion
 *
 * What the risk engine raises about a store. It flags and does nothing else:
 * no payment is refused, no settlement held, no store suspended. The engine is
 * not an operator and never writes on the desk's trail (docs/adr/0002); what
 * reaches the trail is the operator's decision about the Suspicion.
 *
 * The evidence has no setter. `resolve` is the only change a Suspicion ever
 * goes through: OPEN -> CONFIRMED | DISMISSED, once, with the reason, the
 * operator and the instant. Any other move is a domain error.
 */
export class Suspicion {
  private readonly _id: string;
  private readonly _storeId: string;
  private readonly _type: SuspicionType;
  private _status: SuspicionStatus;
  private readonly _evidence: Readonly<SuspicionEvidence>;
  private _reason?: string;
  private _resolvedBy?: string;
  private _resolvedAt?: Date;
  private readonly _createdAt: Date;

  private constructor(props: SuspicionProps) {
    this._id = props.id;
    this._storeId = props.storeId;
    this._type = props.type;
    this._status = props.status;
    this._evidence = Object.freeze({
      ...props.evidence,
      paymentIds: [...props.evidence.paymentIds],
    });
    this._reason = props.reason;
    this._resolvedBy = props.resolvedBy;
    this._resolvedAt = props.resolvedAt;
    this._createdAt = props.createdAt;
  }

  /**
   * Raise a new Suspicion. It is born OPEN, with its evidence frozen.
   */
  static raise(props: RaiseSuspicionProps): Suspicion {
    return new Suspicion({
      id: crypto.randomUUID(),
      storeId: props.storeId,
      type: props.type,
      status: SUSPICION_STATUS.OPEN,
      evidence: props.evidence,
      createdAt: props.raisedAt ?? new Date(),
    });
  }

  static reconstitute(props: SuspicionProps): Suspicion {
    return new Suspicion(props);
  }

  /**
   * Land the operator's verdict. Only an OPEN Suspicion moves, and only to
   * CONFIRMED or DISMISSED; a resolved one refuses a second decision. The
   * verdict has no effect on the store (docs/adr/0011).
   */
  resolve(status: ResolvedSuspicionStatus, resolution: SuspicionResolution): void {
    if (this._status !== SUSPICION_STATUS.OPEN) {
      throw new InvalidSuspicionTransitionError(this._id, this._status, status);
    }
    this._status = status;
    this._reason = resolution.reason;
    this._resolvedBy = resolution.resolvedBy;
    this._resolvedAt = resolution.resolvedAt ?? new Date();
  }

  get id(): string {
    return this._id;
  }

  get storeId(): string {
    return this._storeId;
  }

  get type(): SuspicionType {
    return this._type;
  }

  get status(): SuspicionStatus {
    return this._status;
  }

  get evidence(): Readonly<SuspicionEvidence> {
    return this._evidence;
  }

  get reason(): string | undefined {
    return this._reason;
  }

  get resolvedBy(): string | undefined {
    return this._resolvedBy;
  }

  get resolvedAt(): Date | undefined {
    return this._resolvedAt;
  }

  get createdAt(): Date {
    return this._createdAt;
  }

  toObject(): SuspicionObject {
    return {
      id: this._id,
      storeId: this._storeId,
      type: this._type,
      status: this._status,
      evidence: { ...this._evidence, paymentIds: [...this._evidence.paymentIds] },
      reason: this._reason ?? null,
      resolvedBy: this._resolvedBy ?? null,
      resolvedAt: this._resolvedAt ?? null,
      createdAt: this._createdAt,
    };
  }
}

export interface SuspicionResolution {
  reason: string;
  /** Operator who decided. */
  resolvedBy: string;
  /** Defaults to now. */
  resolvedAt?: Date;
}

export interface RaiseSuspicionProps {
  storeId: string;
  type: SuspicionType;
  evidence: SuspicionEvidence;
  /** Defaults to now. The sweep passes its own clock. */
  raisedAt?: Date;
}

export interface SuspicionProps {
  id: string;
  storeId: string;
  type: SuspicionType;
  status: SuspicionStatus;
  evidence: SuspicionEvidence;
  reason?: string;
  /** Operator who resolved it. */
  resolvedBy?: string;
  resolvedAt?: Date;
  createdAt: Date;
}

/**
 * Serialized Suspicion, as returned by the operator surface. `createdAt` is
 * when the engine raised it.
 */
export interface SuspicionObject {
  id: string;
  storeId: string;
  type: SuspicionType;
  status: SuspicionStatus;
  evidence: SuspicionEvidence;
  reason: string | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}
