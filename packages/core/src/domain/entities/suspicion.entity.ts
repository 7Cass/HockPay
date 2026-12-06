import { InvalidSuspicionTransitionError } from '../errors/invalid-suspicion-transition.error';

/**
 * Kinds of Suspicion the risk engine raises.
 *
 * A closed set, like the trail's actions: each kind is a rule with its own
 * evidence, and a free-text kind would be a rule nobody wrote. This slice
 * ships only volume (docs/adr/0011).
 */
export const SUSPICION_TYPE = {
  VOLUME: 'VOLUME',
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

/** The two ways out of OPEN. Resolving is final: there is no way back. */
export type SuspicionVerdict =
  typeof SUSPICION_STATUS.CONFIRMED | typeof SUSPICION_STATUS.DISMISSED;

/**
 * Which term of the volume threshold won: the store's own hourly average
 * (times k) or the fixed floor.
 */
export const SUSPICION_REFERENCE = {
  STORE_AVERAGE: 'STORE_AVERAGE',
  FLOOR: 'FLOOR',
} as const;

export type SuspicionReference = (typeof SUSPICION_REFERENCE)[keyof typeof SUSPICION_REFERENCE];

/**
 * What the engine saw when it raised a volume Suspicion, frozen at that moment.
 *
 * Every amount is an integer in cents (docs/adr/0010). The payments are kept by
 * id only: a refund that comes later changes the payment, not this evidence.
 */
export interface VolumeEvidence {
  /** Sum of the LIVE `amount` paid inside the window. */
  measure: number;
  /** Hourly average of the store over the 30 days before the window, rounded down. */
  storeAverage: number;
  floor: number;
  /**
   * `max(ceil(k x history / 720), floor)`: from the unrounded average, so it
   * can be a few cents above `k x storeAverage` (volume-rule.policy.ts).
   */
  threshold: number;
  reference: SuspicionReference;
  windowStart: Date;
  windowEnd: Date;
  paymentIds: string[];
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
  private readonly _evidence: Readonly<VolumeEvidence>;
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
   * The operator's verdict. Only an OPEN Suspicion moves, and only to
   * CONFIRMED or DISMISSED; a resolved one refuses a second decision. The
   * verdict has no effect on the store (docs/adr/0011).
   */
  resolve(verdict: SuspicionVerdict, resolution: SuspicionResolution): void {
    const allowed =
      verdict === SUSPICION_STATUS.CONFIRMED || verdict === SUSPICION_STATUS.DISMISSED;
    if (this._status !== SUSPICION_STATUS.OPEN || !allowed) {
      throw new InvalidSuspicionTransitionError(this._id, this._status, verdict);
    }
    this._status = verdict;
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

  get evidence(): Readonly<VolumeEvidence> {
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
  evidence: VolumeEvidence;
  /** Defaults to now. The sweep passes its own clock. */
  raisedAt?: Date;
}

export interface SuspicionProps {
  id: string;
  storeId: string;
  type: SuspicionType;
  status: SuspicionStatus;
  evidence: VolumeEvidence;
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
  evidence: VolumeEvidence;
  reason: string | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}
