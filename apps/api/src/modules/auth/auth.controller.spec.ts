import { UnauthorizedException } from '@nestjs/common';
import {
  InvalidRefreshTokenError,
  LoginUseCase,
  LogoutUseCase,
  RefreshTokenNotFoundError,
  RefreshTokenUseCase,
  SwitchStoreUseCase,
  SwitchEnvironmentUseCase,
} from '@hockpay/core';
import { AuthController } from './auth.controller';

describe('AuthController', () => {
  const response = () =>
    ({
      cookie: jest.fn(),
      clearCookie: jest.fn(),
    }) as any;

  it('returns 401 instead of 500 when the refresh cookie is missing', async () => {
    const controller = new AuthController(
      {} as LoginUseCase,
      { execute: jest.fn() } as unknown as RefreshTokenUseCase,
      {} as LogoutUseCase,
      {} as SwitchStoreUseCase,
      {} as SwitchEnvironmentUseCase,
    );

    const res = response();

    await expect(
      controller.refreshToken({ cookies: {} } as any, res),
    ).rejects.toThrow(UnauthorizedException);

    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('maps invalid refresh token errors to 401 and clears auth cookies', async () => {
    const controller = new AuthController(
      {} as LoginUseCase,
      {
        execute: jest.fn().mockRejectedValue(new InvalidRefreshTokenError()),
      } as unknown as RefreshTokenUseCase,
      {} as LogoutUseCase,
      {} as SwitchStoreUseCase,
      {} as SwitchEnvironmentUseCase,
    );

    const res = response();

    await expect(
      controller.refreshToken(
        { cookies: { hockpay_rt: 'bad-token' } } as any,
        res,
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('answers 401 without expiring the cookies when the token was already rotated', async () => {
    const controller = new AuthController(
      {} as LoginUseCase,
      {
        execute: jest.fn().mockRejectedValue(new RefreshTokenNotFoundError()),
      } as unknown as RefreshTokenUseCase,
      {} as LogoutUseCase,
      {} as SwitchStoreUseCase,
      {} as SwitchEnvironmentUseCase,
    );

    const res = response();

    await expect(
      controller.refreshToken(
        { cookies: { hockpay_rt: 'rotated-by-another-tab' } } as any,
        res,
      ),
    ).rejects.toThrow(UnauthorizedException);

    // Another tab may have just stored the new pair; expiring the cookies
    // here would delete it.
    expect(res.clearCookie).not.toHaveBeenCalled();
  });

  it('never puts a token in a response body', async () => {
    const tokens = {
      accessToken: 'secret-access',
      refreshToken: 'secret-refresh',
      expiresIn: 900,
    };
    const controller = new AuthController(
      {
        execute: jest.fn().mockResolvedValue({ ...tokens, merchant: {} }),
      } as unknown as LoginUseCase,
      {
        execute: jest.fn().mockResolvedValue(tokens),
      } as unknown as RefreshTokenUseCase,
      {} as LogoutUseCase,
      {
        execute: jest.fn().mockResolvedValue({
          ...tokens,
          store: { id: 's', name: 'S', slug: 's' },
        }),
      } as unknown as SwitchStoreUseCase,
      {
        execute: jest
          .fn()
          .mockResolvedValue({ ...tokens, environment: 'LIVE' }),
      } as unknown as SwitchEnvironmentUseCase,
    );
    const user = { merchantId: 'merchant-1' } as any;

    const bodies = [
      await controller.login({ email: 'a@b.c', password: 'x' }, response()),
      await controller.refreshToken(
        { cookies: { hockpay_rt: 'rt' } } as any,
        response(),
      ),
      await controller.switchStore('s', user, response()),
      await controller.switchEnvironment(
        { environment: 'LIVE' } as any,
        user,
        response(),
      ),
    ];

    for (const body of bodies) {
      expect(JSON.stringify(body)).not.toContain('secret-access');
      expect(JSON.stringify(body)).not.toContain('secret-refresh');
    }
  });
});
