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
   * OPEN Disputas whose Prazo de resposta is at or before `now`, in any store
   * and environment, oldest deadline first. The worker loses them.
   */
  findOverdueOpen(now: Date, take: number): Promise<Array<{ id: string }>>;
}

export interface DisputeListFilter {
  storeId: string;
  environment: Environment;
  status?: DisputeStatus;
}
