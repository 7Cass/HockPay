import { createHash } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import { OperatorRefreshToken, RefreshToken } from '@hockpay/core';
import { OperatorRefreshTokenRepository } from './operator-refresh-token.repository';
import { RefreshTokenRepository } from './refresh-token.repository';

const RAW = 'raw-refresh-token-value';
const HASHED = createHash('sha256').update(RAW).digest('hex');

describe('refresh token storage', () => {
  it('stores and looks up the merchant refresh token only by its SHA-256', async () => {
    const prisma = {
      refreshToken: {
        create: vi.fn().mockResolvedValue(undefined),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const repository = new RefreshTokenRepository(prisma as any);

    await repository.create(RefreshToken.create({ token: RAW, merchantId: 'merchant-1' }));
    await repository.findByToken(RAW);
    await repository.findByTokenForUpdate(RAW);

    expect(prisma.refreshToken.create.mock.calls[0][0].data.token).toBe(HASHED);
    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith({ where: { token: HASHED } });
    expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([HASHED]);
  });

  it('stores and looks up the operator refresh token only by its SHA-256', async () => {
    const prisma = {
      operatorRefreshToken: {
        create: vi.fn().mockResolvedValue(undefined),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const repository = new OperatorRefreshTokenRepository(prisma as any);

    await repository.create(OperatorRefreshToken.create({ token: RAW, operatorId: 'operator-1' }));
    await repository.findByToken(RAW);
    await repository.findByTokenForUpdate(RAW);

    expect(prisma.operatorRefreshToken.create.mock.calls[0][0].data.token).toBe(HASHED);
    expect(prisma.operatorRefreshToken.findUnique).toHaveBeenCalledWith({
      where: { token: HASHED },
    });
    expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([HASHED]);
  });
});
