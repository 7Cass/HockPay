import { InvalidRefreshTokenError } from './invalid-refresh-token.error';

/**
 * Error thrown when the presented refresh token is not on file at all.
 *
 * Rotation deletes the previous token, so this is what a second tab sees when
 * another tab of the same browser refreshed a moment earlier. It is still an
 * invalid token -- same code, same 401 -- but, unlike an expired or revoked
 * one, the cookie the browser holds by now may already be the new pair, so
 * the HTTP layer must not expire it.
 */
export class RefreshTokenNotFoundError extends InvalidRefreshTokenError {}
