import { InvalidRefreshTokenError } from '../../domain/errors/invalid-refresh-token.error';
import { RefreshTokenNotFoundError } from '../../domain/errors/refresh-token-not-found.error';
import { RefreshTokenRevokedError } from '../../domain/errors/refresh-token-revoked.error';
import { TokenExpiredError } from '../../domain/errors/token-expired.error';
import { IJwtServicePort } from '../ports/jwt-service.port';
import { ITokenGeneratorPort } from '../ports/token-generator.port';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { resolveSessionEnvironment } from '../services/session-environment';
import { Environment } from '../../domain/value-objects/environment.vo';

/**
 * Input DTO for RefreshTokenUseCase.
 */
export interface IRefreshTokenInput {
  refreshToken: string;
}

/**
 * Output DTO for RefreshTokenUseCase.
 */
export interface IRefreshTokenOutput {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  /**
   * The environment the new token carries. A refresh may demote LIVE to TEST
   * (step 5), and the dashboard has to learn it or it keeps saying LIVE.
   */
  environment: Environment;
}

/**
 * Use Case: Refresh Token
 *
 * This use case handles token refresh using a refresh token.
 * It validates the refresh token, generates a new access token,
 * and optionally rotates the refresh token.
 */
export class RefreshTokenUseCase {
  constructor(
    private readonly unitOfWork: IUnitOfWork,
    private readonly jwtService: IJwtServicePort,
    private readonly tokenGenerator: ITokenGeneratorPort,
  ) {}

  async execute(input: IRefreshTokenInput): Promise<IRefreshTokenOutput> {
    return this.unitOfWork.execute(async (repos) => {
      // 1. Find the refresh token and lock it for rotation
      const existingToken = await repos.refreshTokenRepository.findByTokenForUpdate(
        input.refreshToken,
      );

      if (!existingToken) {
        throw new RefreshTokenNotFoundError();
      }

      // 2. Check if token is expired
      if (existingToken.isExpired()) {
        throw new TokenExpiredError();
      }

      // 3. Check if token is revoked
      if (existingToken.isRevoked()) {
        throw new RefreshTokenRevokedError();
      }

      // 4. Verify merchant exists and is active
      const merchant = await repos.merchantRepository.findByIdForUpdate(existingToken.merchantId);

      if (!merchant || !merchant.canLogin()) {
        // Revoke the token since merchant is not valid
        existingToken.revoke();
        await repos.refreshTokenRepository.update(existingToken);
        throw new InvalidRefreshTokenError();
      }

      // 5. Reconfer the LIVE enablement before carrying it into a new token.
      // A refresh happens every 15 minutes without the merchant asking for
      // anything, so a stored LIVE would otherwise outlive the approval that
      // justified it. It demotes rather than failing -- and persists the
      // demotion, so the next refresh does not have to rediscover it.
      const environment = await resolveSessionEnvironment(repos.storeRepository, merchant);

      if (environment !== merchant.currentEnvironment) {
        merchant.setCurrentEnvironment(environment);
        await repos.merchantRepository.update(merchant);
      }

      // 6. Generate new access token with current store if available
      const accessToken = await this.jwtService.generateAccessToken(
        merchant.id,
        merchant.currentStoreId ?? null,
        environment,
        '15m',
      );

      // 7. Generate new refresh token (token rotation)
      const newRefreshTokenString = this.tokenGenerator.generateBase64(32);

      // 8. Revoke all old tokens for this merchant (hard delete)
      // This allows creating a new token with the same merchantId
      await repos.refreshTokenRepository.revokeAllForMerchant(merchant.id);

      // 9. Create new refresh token entity (7 days expiration - default)
      const newRefreshToken = RefreshToken.create({
        token: newRefreshTokenString,
        merchantId: merchant.id,
      });

      // 10. Save new refresh token
      await repos.refreshTokenRepository.create(newRefreshToken);

      // 11. Return output
      return {
        accessToken,
        refreshToken: newRefreshTokenString,
        expiresIn: 900, // 15 minutes in seconds
        environment,
      };
    });
  }
}
