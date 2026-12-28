import { Dispute, DisputeStatus } from '../entities/dispute.entity';
import { Environment } from '../value-objects/environment.vo';
import { TimeRange } from '../value-objects/time-range.vo';

/**
 * Repository contract for Disputas.
 *
 * It lives inside `ITransactedRepositories`: opening and closing a Disputa
 * write the Disputa, the balance, the ledger and the outbox in one
 * transaction. The database backs "one Disputa per payment" with a unique
 * index on `payment_id`.
 */
export interface IDisputeRepository {
  create(dispute: Dispute): Promise<void>;

  update(dispute: Dispute): Promise<void>;

  findById(id: string): Promise<Dispute | null>;

  /** Reads the Disputa under a row lock, for a transition. */
  findByIdForUpdate(id: string): Promise<Dispute | null>;

  findByPaymentId(paymentId: string): Promise<Dispute | null>;

  /** A page of one store's Disputas in one environment, newest first. */
  list(filter: DisputeListFilter & { limit: number; offset: number }): Promise<Dispute[]>;

  count(filter: DisputeListFilter): Promise<number>;

  /**
   * OPEN Disputas whose Prazo de resposta is at or before `now`, in any store
   * and environment, oldest deadline first. The worker loses them.
   */
  findOverdueOpen(now: Date, take: number): Promise<Array<{ id: string }>>;

  /**
   * How much of the store's `blocked` the Disputas still hold in one
   * environment: the OPEN and UNDER_REVIEW ones, whatever page is asked.
   */
  summarizeHeld(scope: DisputeScope): Promise<HeldDisputesSummary>;

  /**
   * A page of the desk's queue: every store and both environments unless the
   * filter narrows them, newest first.
   */
  listAcrossStores(
    filter: DeskDisputeFilter & { limit: number; offset: number },
  ): Promise<Dispute[]>;

  countAcrossStores(filter: DeskDisputeFilter): Promise<number>;

  /**
   * The payments of the store's LIVE Disputas opened in `[from, to)`, in any
   * status, won ones too, ordered by the opening. One Disputa per payment, so
   * there is one id per Disputa.
   */
  liveDisputedPaymentIdsBetween(storeId: string, range: TimeRange): Promise<string[]>;

  /** Same filter as `liveDisputedPaymentIdsBetween`: how many, without the ids. */
  liveOpenedCountBetween(storeId: string, range: TimeRange): Promise<number>;
}

/**
 * The desk's filter. Every field is optional on purpose: the desk works the
 * queue of all stores, and each Disputa carries its own store and
 * environment. `statuses` matches any of them (OPEN and UNDER_REVIEW are the
 * Disputas still open).
 */
export interface DeskDisputeFilter {
  storeId?: string;
  environment?: Environment;
  statuses?: DisputeStatus[];
}

export interface DisputeScope {
  storeId: string;
  environment: Environment;
}

export interface HeldDisputesSummary {
  heldCount: number;
  heldAmount: number;
}

export interface DisputeListFilter extends DisputeScope {
  status?: DisputeStatus;
}
