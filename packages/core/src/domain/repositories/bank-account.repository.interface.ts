import { BankAccount } from '../entities/bank-account.entity';
import { Environment } from '../value-objects/environment.vo';

/** Saques de um destino num ambiente: todos, e os ainda em andamento. */
export interface WithdrawalTally {
  total: number;
  active: number;
}

/**
 * Saques de um destino, por ambiente. O destino Pix e da loja, os saques nao:
 * cada um pertence a TEST ou a LIVE. Ambiente sem saque pode faltar.
 */
export type BankAccountUsage = Partial<Record<Environment, WithdrawalTally>>;

export interface IBankAccountRepository {
  /**
   * Creates or updates a BankAccount.
   */
  save(bankAccount: BankAccount): Promise<void>;

  /**
   * Finds a BankAccount by its ID.
   */
  findById(id: string): Promise<BankAccount | null>;

  /**
   * Lists all BankAccounts belonging to a specific Store.
   */
  findByStoreId(storeId: string): Promise<BankAccount[]>;

  /**
   * Returns the withdrawals of every BankAccount of a store, by environment.
   * Accounts without any withdrawal are absent.
   */
  findUsageByStoreId(storeId: string): Promise<Record<string, BankAccountUsage>>;

  /**
   * Resets the isDefault flag for all accounts belonging to the store
   * except the specified one.
   */
  clearDefaultFlagExcept(storeId: string, keepDefaultId: string): Promise<void>;

  /**
   * Deletes a BankAccount by ID.
   */
  delete(id: string): Promise<void>;
}
