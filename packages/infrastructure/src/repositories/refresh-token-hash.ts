import { createHash } from 'crypto';

/**
 * Refresh tokens (merchant and operator) are stored only as their SHA-256, like
 * API keys: a leaked row, dump or backup must not be a live session. The token
 * carries 32 random bytes, so an unsalted hash is enough. Every read and write
 * of the `token` column goes through this function, never the raw value.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
