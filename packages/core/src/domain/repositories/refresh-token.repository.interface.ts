import { RefreshToken } from '../entities/refresh-token.entity';

/**
 * Repository interface for the merchant's RefreshToken.
 *
 * Lives in the domain, next to the other repositories, because the Unit of Work
 * hands it out inside the transaction: the domain cannot depend on application.
 */
export interface IRefreshTokenRepository {
  /**
   * Create a new refresh token.
   * If an active token already exists for the merchant, it should be revoked.
   */
  create(token: RefreshToken): Promise<void>;

  /**
   * Find a refresh token by its token string.
   */
  findByToken(token: string): Promise<RefreshToken | null>;

  /**
   * Find a refresh token and lock the row for the current transaction.
   */
  findByTokenForUpdate(token: string): Promise<RefreshToken | null>;

  /**
   * Find the active refresh token for a merchant.
   */
  findByMerchantId(merchantId: string): Promise<RefreshToken | null>;

  /**
   * Update an existing refresh token (e.g., revoke).
   */
  update(token: RefreshToken): Promise<void>;

  /**
   * Revoke all active tokens for a merchant.
   */
  revokeAllForMerchant(merchantId: string): Promise<void>;

  /**
   * Delete revoked tokens that have expired (cleanup).
   */
  deleteExpired(): Promise<void>;
}
