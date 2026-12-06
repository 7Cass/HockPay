import { Suspicion, SuspicionType } from '../entities/suspicion.entity';

/**
 * Repository contract for Suspicions.
 *
 * It lives inside `ITransactedRepositories`, so a resolution can write the
 * Suspicion and the trail line in the same transaction (docs/adr/0002). The
 * database backs "at most one OPEN per store and type" with a partial unique
 * index, under the cron's distributed lock.
 */
export interface ISuspicionRepository {
  create(suspicion: Suspicion): Promise<void>;

  findById(id: string): Promise<Suspicion | null>;

  /**
   * Write the resolution of a Suspicion, only if it is still OPEN. Returns
   * false when another decision got there first: two operators deciding at
   * once must not produce two verdicts.
   */
  resolve(suspicion: Suspicion): Promise<boolean>;

  /** The OPEN Suspicion of a store and type, if there is one. */
  findOpen(storeId: string, type: SuspicionType): Promise<Suspicion | null>;

  /**
   * The Suspicion of a store and type whose window ends last, in any state.
   * The next detection only counts payments after that window (the cut).
   */
  findLatest(storeId: string, type: SuspicionType): Promise<Suspicion | null>;

  /** A page of OPEN Suspicions, oldest first. */
  listOpen(page: SuspicionPage): Promise<Suspicion[]>;

  /** How many Suspicions are OPEN, ignoring the page. */
  countOpen(): Promise<number>;

  /** A page of one store's Suspicions, in any state, newest first. */
  listByStore(page: StoreSuspicionPage): Promise<Suspicion[]>;

  /** How many Suspicions the store has, in any state, ignoring the page. */
  countByStore(storeId: string): Promise<number>;
}

export interface SuspicionPage {
  limit: number;
  offset: number;
}

export interface StoreSuspicionPage extends SuspicionPage {
  storeId: string;
}
