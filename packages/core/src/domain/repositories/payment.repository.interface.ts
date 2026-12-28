import { Payment } from '../entities/payment.entity';
import { LineItemObject } from '../entities/line-item.entity';
import { PaymentStatus } from '../enums/payment-status.enum';
import { CardAttemptCount } from '../policies/decline-rate-rule.policy';
import { RefundableAmounts } from '../policies/release-amount.policy';
import { Environment } from '../value-objects/environment.vo';
import { TimeRange } from '../value-objects/time-range.vo';

/**
 * Options for listing payments.
 */
export interface ListPaymentsOptions {
  storeId: string;
  page?: number;
  limit?: number;
  status?: PaymentStatus;
  customerId?: string;
  externalId?: string;
  startDate?: Date;
  endDate?: Date;
  /**
   * Required: the ledger is split by environment (docs/adr/0003), and a list
   * without it mixed TEST and LIVE payments of the same store.
   */
  environment: Environment;
}

/**
 * Result of listing payments.
 */
export interface ListPaymentsResult {
  payments: Payment[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * Interface for Payment Repository.
 *
 * This interface is defined in the domain layer and represents the contract
 * that any infrastructure implementation must follow.
 */
export interface SettlementCursor {
  id: string;
  expectedReleaseAt: Date;
}

export interface IPaymentRepository {
  /**
   * Save a new payment to the repository.
   */
  save(payment: Payment): Promise<void>;

  /**
   * Persist immutable payment item snapshots for a payment.
   */
  saveItems(paymentId: string, items: LineItemObject[]): Promise<void>;

  /**
   * Find a payment by ID.
   * Returns null if not found.
   */
  findById(id: string): Promise<Payment | null>;

  /**
   * Find a payment by ID and lock it for update within the current transaction.
   * Returns null if not found.
   */
  findByIdForUpdate(id: string): Promise<Payment | null>;

  /**
   * Find a payment by ID and store ID.
   * This ensures the payment belongs to the store.
   * Returns null if not found or doesn't belong to the store.
   */
  findByIdAndStoreId(id: string, storeId: string): Promise<Payment | null>;

  findByIdsAndStoreId(ids: string[], storeId: string): Promise<Payment[]>;

  /**
   * Find a payment by ID and store ID and lock it for update within the current transaction.
   * Returns null if not found or doesn't belong to the store.
   */
  findByIdAndStoreIdForUpdate(id: string, storeId: string): Promise<Payment | null>;

  /**
   * Find a payment by Pix transaction ID.
   * Returns null if not found.
   */
  findByPixTxId(pixTxId: string): Promise<Payment | null>;

  /**
   * List payments with pagination and filters.
   */
  list(options: ListPaymentsOptions): Promise<ListPaymentsResult>;

  /**
   * List payments that belong to a Pix charge and store.
   */
  findByPixChargeIdAndStoreId(pixChargeId: string, storeId: string): Promise<Payment[]>;

  /**
   * List payments for multiple Pix charges in the same store.
   */
  listByPixChargeIdsAndStoreId(pixChargeIds: string[], storeId: string): Promise<Payment[]>;

  /**
   * Update a payment.
   */
  update(payment: Payment): Promise<void>;

  /**
   * Delete a payment by ID.
   */
  delete(id: string): Promise<void>;

  /**
   * Check if an external ID already exists for a store.
   */
  externalIdExists(externalId: string, storeId: string, environment: Environment): Promise<boolean>;

  /**
   * One page of the store's confirmed payments whose expected release date is
   * at or before `now`, oldest first (`expectedReleaseAt`, then `id`). Pass the last item of the previous page as `after`
   * to read the next one: the cursor moves past payments whose release failed,
   * so they never take the place of the ones behind them.
   */
  findConfirmedForSettlement(
    storeId: string,
    now: Date,
    take: number,
    after?: SettlementCursor,
  ): Promise<SettlementCursor[]>;

  /**
   * The earliest expected release date among the store's CONFIRMED payments in
   * that environment, overdue ones included. Null when there is none.
   */
  findEarliestExpectedRelease(storeId: string, environment: Environment): Promise<Date | null>;

  /**
   * The store's CONFIRMED payments in that environment expected to be released
   * before `before`: the earliest date, and the sums of what they are worth and
   * of what their processed refunds gave back. Null when there is none.
   */
  sumConfirmedReleasingBefore(
    storeId: string,
    environment: Environment,
    before: Date,
  ): Promise<ReleasingSum | null>;

  findPendingExpired(now: Date, take: number): Promise<Array<{ id: string; storeId: string }>>;

  /**
   * Payments whose scheduled Disputa (`disputeScheduledAt`, set by the Cartao
   * de teste that contests) is at or before `now`, in any store and
   * environment, oldest first. The worker opens them.
   */
  findDueScheduledDisputes(
    now: Date,
    take: number,
  ): Promise<Array<{ id: string; storeId: string }>>;

  /**
   * Sum of `amount` and the ids of the store's LIVE payments whose `paidAt`
   * falls in `[from, to)`. Counts by `paidAt`, not by status: a payment
   * released or refunded since then is still in the sum.
   */
  liveVolumeBetween(storeId: string, range: TimeRange): Promise<LiveVolume>;

  /** Same filter as `liveVolumeBetween`: the sum and how many, without the ids. */
  livePaidSummaryBetween(storeId: string, range: TimeRange): Promise<LivePaidSummary>;

  /** Same filter as `liveVolumeBetween`: the largest `amount`, or 0 if none. */
  liveLargestPaidBetween(storeId: string, range: TimeRange): Promise<number>;

  /**
   * Same filter as `liveVolumeBetween`, only the payments with
   * `amount >= minAmount`, ordered by `paidAt`.
   */
  livePaidIdsAtLeast(storeId: string, range: TimeRange, minAmount: number): Promise<string[]>;

  /**
   * Ids of the store's LIVE payments whose `createdAt` falls in `[from, to)`,
   * in any status (pending, paid, expired or failed), ordered by `createdAt`.
   */
  liveCreatedIdsBetween(storeId: string, range: TimeRange): Promise<string[]>;

  /** Same filter as `liveCreatedIdsBetween`: how many, without the ids. */
  liveCreatedCountBetween(storeId: string, range: TimeRange): Promise<number>;

  /**
   * The store's LIVE credit card payments whose `createdAt` falls in
   * `[from, to)`: how many, in any status, and the ids of the declined ones
   * (`FAILED`), ordered by `createdAt`. For a card `createdAt` is the instant
   * of the decision. Pix is never counted, whatever its status.
   */
  liveCardAttemptsBetween(storeId: string, range: TimeRange): Promise<LiveCardAttempts>;

  /** Same filter as `liveCardAttemptsBetween`: how many and how many declined. */
  liveCardAttemptSummaryBetween(storeId: string, range: TimeRange): Promise<CardAttemptCount>;

  /**
   * How many of the store's LIVE credit cards were approved in `[from, to)`:
   * the filter of `liveVolumeBetween`, by `paidAt` and in any later status,
   * without the Pix.
   */
  liveCardSalesCountBetween(storeId: string, range: TimeRange): Promise<number>;
}

export interface ReleasingSum extends RefundableAmounts {
  earliest: Date;
}

export interface LiveCardAttempts {
  attempts: number;
  declinedIds: string[];
}

export interface LiveVolume {
  total: number;
  paymentIds: string[];
}

export interface LivePaidSummary {
  total: number;
  count: number;
}
