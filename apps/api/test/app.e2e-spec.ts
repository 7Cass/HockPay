import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  InvalidSlugFormatError,
  RefreshTokenNotFoundError,
  SlugAlreadyExistsError,
  TokenExpiredError,
} from '@hockpay/core';
import { createApiE2eTestApp, ApiE2eMocks } from './test-app';

const merchant = {
  id: 'merchant-1',
  name: 'Smoke Merchant',
  email: 'merchant@hockpay.local',
  document: '12345678909',
  formattedDocument: '123.456.789-09',
  documentType: 'CPF' as const,
};

const store = {
  id: 'store-1',
  merchantId: 'merchant-1',
  name: 'Main Store',
  slug: 'main-store',
  isActive: true,
  isLiveEnabled: () => true,
  commercialTerms: {
    PIX: { feePercent: 0.99, feeFixed: 5, releaseDays: 1 },
    CREDIT_CARD: { feePercent: 2.99, feeFixed: 49, releaseDays: 30 },
  },
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function setCookies(response: request.Response): string[] {
  const header = response.headers['set-cookie'];
  if (!header) {
    return [];
  }

  return Array.isArray(header) ? header : [header];
}

describe('API HTTP boundary (e2e)', () => {
  let app: INestApplication;
  let mocks: ApiE2eMocks;

  beforeEach(async () => {
    const testApp = await createApiE2eTestApp();
    app = testApp.app;
    mocks = testApp.mocks;
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /api/v1/health/live returns liveness and request id', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .set('x-request-id', 'e2e-request-id')
      .expect(200);

    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toBe('e2e-request-id');
  });

  it('auth login, refresh and logout manage HTTP-only cookies', async () => {
    mocks.loginUseCase.execute.mockResolvedValue({
      accessToken: 'access-token-1',
      refreshToken: 'refresh-token-1',
      expiresIn: 900,
      merchant,
    });
    mocks.refreshTokenUseCase.execute.mockResolvedValue({
      accessToken: 'access-token-2',
      refreshToken: 'refresh-token-2',
      expiresIn: 900,
      environment: 'TEST',
    });
    mocks.logoutUseCase.execute.mockResolvedValue(undefined);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: merchant.email, password: '12345678' })
      .expect(200);

    expect(mocks.loginUseCase.execute).toHaveBeenCalledWith({
      email: merchant.email,
      password: '12345678',
    });
    // The tokens live only in the httpOnly cookies: a body is readable by any
    // script on the page, which is what httpOnly exists to prevent.
    expect(login.body).toEqual({ expiresIn: 900, merchant });
    expect(setCookies(login)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at=access-token-1'),
        expect.stringContaining('hockpay_rt=refresh-token-1'),
      ]),
    );

    const refresh = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'hockpay_rt=refresh-token-1')
      .expect(200);

    expect(mocks.refreshTokenUseCase.execute).toHaveBeenCalledWith({
      refreshToken: 'refresh-token-1',
    });
    expect(refresh.body).toEqual({ expiresIn: 900, environment: 'TEST' });
    expect(setCookies(refresh)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at=access-token-2'),
        expect.stringContaining('hockpay_rt=refresh-token-2'),
      ]),
    );

    // Deliberately WITHOUT `hockpay_rt`: that cookie is scoped to
    // `/api/v1/auth/refresh`, so a browser never sends it here. The previous
    // version of this test set it by hand and proved only that the controller
    // could read a cookie it never receives in production.
    const logout = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .expect(204);

    expect(mocks.logoutUseCase.execute).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
    });
    expect(setCookies(logout)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at='),
        expect.stringContaining('hockpay_rt='),
      ]),
    );
  });

  it.each([
    {},
    { email: 123, password: '12345678' },
    { email: { x: 1 }, password: 'a' },
    { email: merchant.email },
  ])('POST /api/v1/auth/login answers 400, not 500, to %j', async (body) => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send(body)
      .expect(400);

    expect(response.body.error.statusCode).toBe(400);
    expect(mocks.loginUseCase.execute).not.toHaveBeenCalled();
  });

  it('POST /api/v1/auth/login leaves the password policy to registration', async () => {
    mocks.loginUseCase.execute.mockResolvedValue({
      accessToken: 'access-token-1',
      refreshToken: 'refresh-token-1',
      expiresIn: 900,
      merchant,
    });

    // A short password is a wrong password (401 from the use case), not a 400
    // that discloses the length rule.
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: merchant.email, password: 'short' })
      .expect(200);

    expect(mocks.loginUseCase.execute).toHaveBeenCalledWith({
      email: merchant.email,
      password: 'short',
    });
  });

  it('POST /api/v1/auth/refresh keeps the cookies when another tab already rotated the token', async () => {
    mocks.refreshTokenUseCase.execute.mockRejectedValue(
      new RefreshTokenNotFoundError(),
    );

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'hockpay_rt=rotated-a-moment-ago')
      .expect(401);

    // The browser may already hold the pair the other tab received; expiring
    // the cookies here would delete it and log every tab out.
    expect(setCookies(response)).toEqual([]);
  });

  it('POST /api/v1/auth/refresh clears the cookies of an expired session', async () => {
    mocks.refreshTokenUseCase.execute.mockRejectedValue(
      new TokenExpiredError(),
    );

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'hockpay_rt=expired')
      .expect(401);

    expect(setCookies(response)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at=;'),
        expect.stringContaining('hockpay_rt=;'),
      ]),
    );
  });

  it('refuses logout without a session, and revokes nothing', async () => {
    // Logout revokes by principal, so it needs one. A refresh cookie alone is
    // not a session -- and it does not reach this route anyway.
    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', 'hockpay_rt=refresh-token-2')
      .expect(401);

    expect(mocks.logoutUseCase.execute).not.toHaveBeenCalled();
  });

  it('GET /api/v1/stores requires a JWT cookie and lists stores', async () => {
    mocks.listStoresUseCase.execute.mockResolvedValue({ stores: [store] });

    await request(app.getHttpServer()).get('/api/v1/stores').expect(401);

    const response = await request(app.getHttpServer())
      .get('/api/v1/stores')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .expect(200);

    expect(mocks.listStoresUseCase.execute).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
    });
    expect(response.body.stores).toHaveLength(1);
    expect(response.body.stores[0]).toMatchObject({
      id: 'store-1',
      merchantId: 'merchant-1',
      slug: 'main-store',
    });
  });

  it('POST /api/v1/stores creates a store and returns store-context tokens', async () => {
    mocks.createStoreUseCase.execute.mockResolvedValue({
      store,
      accessToken: 'store-access-token',
      refreshToken: 'store-refresh-token',
      expiresIn: 900,
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/stores')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ name: 'Main Store', slug: 'main-store' })
      .expect(201);

    expect(mocks.createStoreUseCase.execute).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      name: 'Main Store',
      slug: 'main-store',
    });
    expect(response.body).toMatchObject({
      expiresIn: 900,
      store: {
        id: 'store-1',
        slug: 'main-store',
      },
    });
    expect(response.body).not.toHaveProperty('accessToken');
    expect(response.body).not.toHaveProperty('refreshToken');
    expect(setCookies(response)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at=store-access-token'),
        expect.stringContaining('hockpay_rt=store-refresh-token'),
      ]),
    );
  });

  it('POST /api/v1/stores returns validation errors before the use case', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/stores')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ name: 'Main Store', slug: 'Invalid Slug' })
      .expect(400);

    expect(mocks.createStoreUseCase.execute).not.toHaveBeenCalled();
    expect(response.body.error).toMatchObject({
      code: 'BAD_REQUEST',
      statusCode: 400,
    });
  });

  it('POST /api/v1/stores maps duplicate and invalid slug domain errors', async () => {
    mocks.createStoreUseCase.execute.mockRejectedValueOnce(
      new SlugAlreadyExistsError('main-store'),
    );

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/stores')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ name: 'Main Store', slug: 'main-store' })
      .expect(409);

    expect(duplicate.body.error).toMatchObject({
      code: 'SLUG_ALREADY_EXISTS',
      statusCode: 409,
    });

    mocks.createStoreUseCase.execute.mockRejectedValueOnce(
      new InvalidSlugFormatError('bad-slug'),
    );

    const invalid = await request(app.getHttpServer())
      .post('/api/v1/stores')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ name: 'Main Store', slug: 'bad-slug' })
      .expect(400);

    expect(invalid.body.error).toMatchObject({
      code: 'INVALID_SLUG_FORMAT',
      statusCode: 400,
    });
  });

  it('GET /api/v1/withdrawals/policy reaches the policy, and not a withdrawal with id "policy"', async () => {
    const policy = {
      policy: {
        feeInCents: 199,
        minAmountInCents: 1000,
        maxAmountInCents: 500000,
        dailyAmountLimitInCents: 1000000,
        dailyCountLimit: 10,
      },
      today: {
        requestedAmountInCents: 0,
        requestedCount: 0,
        remainingAmountInCents: 1000000,
        remainingCount: 10,
      },
    };
    mocks.getWithdrawalPolicyUseCase.execute.mockResolvedValueOnce(policy);

    const response = await request(app.getHttpServer())
      .get('/api/v1/withdrawals/policy')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .expect(200);

    expect(response.body).toEqual(policy);
    expect(mocks.getWithdrawalPolicyUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      environment: 'TEST',
    });
    expect(mocks.getWithdrawalUseCase.execute).not.toHaveBeenCalled();
  });

  it('GET /api/v1/withdrawals returns NO_CURRENT_STORE for a valid JWT without store context', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/withdrawals')
      .set('Cookie', 'hockpay_at=valid-access-token-without-store')
      .expect(403);

    expect(response.body.error).toMatchObject({
      code: 'NO_CURRENT_STORE',
      statusCode: 403,
    });
    expect(response.body.error.code).not.toBe('FORBIDDEN');
    expect(mocks.listWithdrawalsUseCase.execute).not.toHaveBeenCalled();
    expect(
      mocks.createWithdrawalUseCase.executeInTransaction,
    ).not.toHaveBeenCalled();
    expect(mocks.getWithdrawalUseCase.execute).not.toHaveBeenCalled();
    expect(
      mocks.transactionalIdempotencyService.execute,
    ).not.toHaveBeenCalled();
  });

  it('POST /api/v1/withdrawals returns NO_CURRENT_STORE before withdrawal or idempotency operation for a valid JWT without store context', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/withdrawals')
      .set('Cookie', 'hockpay_at=valid-access-token-without-store')
      .set('Idempotency-Key', 'withdrawal-no-store-1')
      .send({ bankAccountId: 'bank-account-1', amount: 1000 })
      .expect(403);

    expect(response.body.error).toMatchObject({
      code: 'NO_CURRENT_STORE',
      statusCode: 403,
    });
    expect(response.body.error.code).not.toBe('FORBIDDEN');
    expect(response.body.error.code).not.toBe('IDEMPOTENCY_STORE_REQUIRED');
    expect(
      mocks.createWithdrawalUseCase.executeInTransaction,
    ).not.toHaveBeenCalled();
    expect(mocks.listWithdrawalsUseCase.execute).not.toHaveBeenCalled();
    expect(mocks.getWithdrawalUseCase.execute).not.toHaveBeenCalled();
    expect(
      mocks.transactionalIdempotencyService.execute,
    ).not.toHaveBeenCalled();
  });
  it('POST /api/v1/auth/switch-environment reissues the cookie pair', async () => {
    mocks.switchEnvironmentUseCase.execute.mockResolvedValue({
      accessToken: 'live-access-token',
      refreshToken: 'live-refresh-token',
      expiresIn: 900,
      environment: 'LIVE',
    });

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/switch-environment')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ environment: 'LIVE' })
      .expect(200);

    expect(mocks.switchEnvironmentUseCase.execute).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      environment: 'LIVE',
    });
    expect(response.body).toEqual({ expiresIn: 900, environment: 'LIVE' });

    // The response is what tells the screen which environment it is actually
    // in, so a silent fallback in the guard cannot masquerade as a switch.
    expect(setCookies(response)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('hockpay_at=live-access-token'),
        expect.stringContaining('hockpay_rt=live-refresh-token'),
      ]),
    );
  });

  it('POST /api/v1/auth/switch-environment rejects an environment outside TEST|LIVE', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/switch-environment')
      .set('Cookie', 'hockpay_at=valid-access-token')
      .send({ environment: 'STAGING' })
      .expect(400);

    expect(mocks.switchEnvironmentUseCase.execute).not.toHaveBeenCalled();
  });

  it('POST /api/v1/auth/switch-environment is closed to an API key', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/switch-environment')
      .set('Authorization', 'Bearer hk_test_secret')
      .send({ environment: 'LIVE' })
      .expect(401);

    expect(mocks.switchEnvironmentUseCase.execute).not.toHaveBeenCalled();
  });
});
