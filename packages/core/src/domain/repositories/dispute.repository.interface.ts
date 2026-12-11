import { Dispute, DisputeStatus } from '../entities/dispute.entity';
import { Environment } from '../value-objects/environment.vo';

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
   * How much of the store's `blocked` the Disputas still hold in one
   * environment: the OPEN and UNDER_REVIEW ones, whatever page is asked.
   */
  summarizeHeld(scope: DisputeScope): Promise<HeldDisputesSummary>;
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
