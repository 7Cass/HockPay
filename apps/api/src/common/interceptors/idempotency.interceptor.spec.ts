import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import {
  Environment,
  IdempotencyKey,
  IdempotencyKeyStatus,
} from '@hockpay/core';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyOptions } from '../decorators/idempotent.decorator';
import {
  createIdempotencyFingerprint,
  generateIdempotencyCacheKey,
} from '../idempotency/idempotency-fingerprint';
import { getIdempotencyRequestContext } from '../idempotency/idempotency-request-context';

describe('IdempotencyInterceptor', () => {
  const handler = function handler() {};
  const controller = class TestController {};

  function makeExecutionContext(request: any, response = makeResponse()) {
    return {
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
  }

  function makeResponse() {
    return {
      setHeader: jest.fn(),
      status: jest.fn(),
    };
  }

  function makeNext(result: unknown = { ok: true }): CallHandler {
    return {
      handle: jest.fn(() => of(result)),
    };
  }

  // `any`: o interceptor le o Request do express, e o teste so monta o
  // pedaco que ele usa.
  function makeRequest(overrides: Partial<any> = {}): any {
    return {
      method: 'POST',
      path: '/api/v1/payments',
      body: { amount: 1000 },
      headers: { 'idempotency-key': 'idem-1' },
      store: { id: 'store-1' },
      ...overrides,
    };
  }

  function makeInterceptor(input: {
    options?: IdempotencyOptions;
    cached?: unknown;
    dbRecord?: unknown;
    repository?: any | null;
  }) {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(input.options),
    };
    const cacheService = {
      get: jest.fn().mockResolvedValue(input.cached ?? null),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const hasRepositoryOverride = Object.prototype.hasOwnProperty.call(
      input,
      'repository',
    );
    const repository = !hasRepositoryOverride
      ? { findCompleted: jest.fn().mockResolvedValue(input.dbRecord ?? null) }
      : input.repository;

    return {
      interceptor: new IdempotencyInterceptor(
        reflector as unknown as Reflector,
        cacheService as any,
        repository,
      ),
      reflector,
      cacheService,
      repository,
    };
  }

  function matchingCachedResponse(body = { payment: { id: 'pay-1' } }) {
    const fingerprint = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/payments',
      body: { amount: 1000 },
    });

    return {
      ...fingerprint,
      responseBody: body,
      responseStatus: 201,
    };
  }

  function matchingDbRecord(
    body = { payment: { id: 'pay-db-1' } },
    expiresAt = new Date(Date.now() + 3600_000),
  ) {
    const fingerprint = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/payments',
      body: { amount: 1000 },
    });

    return IdempotencyKey.reconstitute({
      id: 'idem-db-1',
      key: 'idem-1',
      storeId: 'store-1',
      requestMethod: fingerprint.requestMethod,
      requestPath: fingerprint.requestPath,
      requestHash: fingerprint.requestHash,
      responseBody: body,
      responseStatus: 201,
      status: IdempotencyKeyStatus.COMPLETED,
      completedAt: new Date('2026-01-01T00:00:00.000Z'),
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt,
    });
  }

  it('bypasses requests without the idempotent decorator', async () => {
    const { interceptor, cacheService, repository } = makeInterceptor({});
    const request = makeRequest();
    const next = makeNext({ passed: true });

    await expect(
      lastValueFrom(interceptor.intercept(makeExecutionContext(request), next)),
    ).resolves.toEqual({ passed: true });
    expect(next.handle).toHaveBeenCalledTimes(1);
    expect(cacheService.get).not.toHaveBeenCalled();
    expect(repository.findCompleted).not.toHaveBeenCalled();
  });

  it('rejects required idempotent requests without a header', async () => {
    const { interceptor } = makeInterceptor({ options: { required: true } });
    const request = makeRequest({ headers: {} });

    await expect(
      lastValueFrom(
        interceptor.intercept(makeExecutionContext(request), makeNext()),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bypasses optional idempotent requests without a header', async () => {
    const { interceptor, cacheService } = makeInterceptor({
      options: { required: false },
    });
    const request = makeRequest({ headers: {} });
    const next = makeNext({ passed: true });

    await expect(
      lastValueFrom(interceptor.intercept(makeExecutionContext(request), next)),
    ).resolves.toEqual({ passed: true });
    expect(cacheService.get).not.toHaveBeenCalled();
  });

  it('rejects idempotent requests without authenticated store context', async () => {
    const { interceptor } = makeInterceptor({ options: { required: true } });
    const request = makeRequest({ store: undefined });
    const rejection = lastValueFrom(
      interceptor.intercept(makeExecutionContext(request), makeNext()),
    );

    await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
    await expect(rejection).rejects.toMatchObject({
      response: expect.objectContaining({
        error: expect.objectContaining({
          code: 'IDEMPOTENCY_STORE_REQUIRED',
        }),
      }),
    });
  });

  it('rejects JWT requests without a current store as NO_CURRENT_STORE', async () => {
    const { interceptor } = makeInterceptor({ options: { required: true } });
    const request = makeRequest({
      authType: 'jwt',
      store: undefined,
      user: { sub: 'merchant-1', storeId: null },
    });
    const rejection = lastValueFrom(
      interceptor.intercept(makeExecutionContext(request), makeNext()),
    );

    await expect(rejection).rejects.toBeInstanceOf(ForbiddenException);
    await expect(rejection).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'NO_CURRENT_STORE',
      }),
    });
  });

  it('uses JWT user storeId when request.store is absent', async () => {
    const { interceptor, cacheService, repository } = makeInterceptor({
      options: { required: true },
    });
    const request = makeRequest({
      store: undefined,
      authType: 'jwt',
      user: { sub: 'merchant-1', storeId: 'store-from-user' },
    });

    await lastValueFrom(
      interceptor.intercept(makeExecutionContext(request), makeNext()),
    );

    expect(cacheService.get).toHaveBeenCalledWith(
      generateIdempotencyCacheKey(
        'idem-1',
        'store-from-user',
        Environment.TEST,
      ),
    );
    expect(repository.findCompleted).toHaveBeenCalledWith(
      'idem-1',
      'store-from-user',
      Environment.TEST,
    );
  });

  it('normalizes array headers, trims keys, and exposes ttl in request context', async () => {
    const { interceptor, cacheService, repository } = makeInterceptor({
      options: { required: true, ttlSeconds: 123 },
    });
    const request = makeRequest({
      headers: { 'idempotency-key': ['  idem-array  ', 'ignored'] },
    });

    await lastValueFrom(
      interceptor.intercept(makeExecutionContext(request), makeNext()),
    );

    expect(cacheService.get).toHaveBeenCalledWith(
      generateIdempotencyCacheKey('idem-array', 'store-1', Environment.TEST),
    );
    expect(repository.findCompleted).toHaveBeenCalledWith(
      'idem-array',
      'store-1',
      Environment.TEST,
    );
    expect(getIdempotencyRequestContext(request)).toEqual({
      key: 'idem-array',
      ttlSeconds: 123,
      fingerprint: createIdempotencyFingerprint({
        method: 'POST',
        path: '/api/v1/payments',
        body: { amount: 1000 },
      }),
    });
  });

  it('hands the raw-body fingerprint to the transactional service (C46)', async () => {
    // O ValidationPipe roda depois e transforma o body (quantity '2' -> 2).
    // O registro tem de nascer do mesmo hash que o interceptor compara.
    const { interceptor } = makeInterceptor({ options: { required: true } });
    const request = makeRequest({
      path: '/api/v1/checkout-sessions',
      body: { items: [{ productId: 'p1', quantity: '2' }] },
    });

    await lastValueFrom(
      interceptor.intercept(makeExecutionContext(request), makeNext()),
    );

    expect(getIdempotencyRequestContext(request)?.fingerprint).toEqual(
      createIdempotencyFingerprint({
        method: 'POST',
        path: '/api/v1/checkout-sessions',
        body: { items: [{ productId: 'p1', quantity: '2' }] },
      }),
    );
  });

  it('rejects an Idempotency-Key longer than 255 characters (C51)', async () => {
    const { interceptor, cacheService } = makeInterceptor({
      options: { required: true },
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(
          makeExecutionContext(
            makeRequest({ headers: { 'idempotency-key': 'k'.repeat(256) } }),
          ),
          makeNext(),
        ),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cacheService.get).not.toHaveBeenCalled();
  });

  it('replays a matching Redis response', async () => {
    const response = makeResponse();
    const { interceptor, repository } = makeInterceptor({
      options: { required: true },
      cached: matchingCachedResponse(),
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(
          makeExecutionContext(makeRequest(), response),
          makeNext(),
        ),
      ),
    ).resolves.toEqual({ payment: { id: 'pay-1' } });
    expect(response.setHeader).toHaveBeenCalledWith(
      'x-idempotency-replayed',
      'true',
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'x-idempotency-key',
      'idem-1',
    );
    expect(response.status).toHaveBeenCalledWith(201);
    expect(repository.findCompleted).not.toHaveBeenCalled();
  });

  it('rejects a conflicting Redis response fingerprint', async () => {
    const cached = {
      ...matchingCachedResponse(),
      requestPath: '/api/v1/refunds',
    };
    const { interceptor } = makeInterceptor({
      options: { required: true },
      cached,
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(makeExecutionContext(makeRequest()), makeNext()),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('replays a matching PostgreSQL record and backfills Redis', async () => {
    const response = makeResponse();
    const dbRecord = matchingDbRecord();
    const { interceptor, cacheService } = makeInterceptor({
      options: { required: true },
      dbRecord,
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(
          makeExecutionContext(makeRequest(), response),
          makeNext(),
        ),
      ),
    ).resolves.toEqual({ payment: { id: 'pay-db-1' } });
    expect(response.setHeader).toHaveBeenCalledWith(
      'x-idempotency-replayed',
      'true',
    );
    expect(response.status).toHaveBeenCalledWith(201);
    expect(cacheService.set).toHaveBeenCalledWith(
      generateIdempotencyCacheKey('idem-1', 'store-1', Environment.TEST),
      expect.objectContaining({
        responseBody: { payment: { id: 'pay-db-1' } },
        responseStatus: 201,
      }),
      expect.any(Number),
    );
  });

  it('backfills Redis only for what is left of the record TTL (C50)', async () => {
    const dbRecord = matchingDbRecord(undefined, new Date(Date.now() + 60_000));
    const { interceptor, cacheService } = makeInterceptor({
      options: { required: true },
      dbRecord,
    });

    await lastValueFrom(
      interceptor.intercept(makeExecutionContext(makeRequest()), makeNext()),
    );

    const ttl = cacheService.set.mock.calls[0][2];
    expect(ttl).toBeGreaterThan(50);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('rejects a conflicting PostgreSQL record fingerprint', async () => {
    const dbRecord = matchingDbRecord();
    jest.spyOn(dbRecord, 'matchesRequest').mockReturnValue(false);
    const { interceptor } = makeInterceptor({
      options: { required: true },
      dbRecord,
    });

    await expect(
      lastValueFrom(
        interceptor.intercept(makeExecutionContext(makeRequest()), makeNext()),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('continues on Redis and PostgreSQL cache miss', async () => {
    const { interceptor, cacheService, repository } = makeInterceptor({
      options: { required: true },
    });
    const next = makeNext({ created: true });

    await expect(
      lastValueFrom(
        interceptor.intercept(makeExecutionContext(makeRequest()), next),
      ),
    ).resolves.toEqual({ created: true });
    expect(cacheService.get).toHaveBeenCalledTimes(1);
    expect(repository.findCompleted).toHaveBeenCalledWith(
      'idem-1',
      'store-1',
      Environment.TEST,
    );
    expect(next.handle).toHaveBeenCalledTimes(1);
  });

  it('continues in Redis-only mode when repository is not installed', async () => {
    const { interceptor, cacheService } = makeInterceptor({
      options: { required: true },
      repository: undefined,
    });
    const next = makeNext({ created: true });

    await expect(
      lastValueFrom(
        interceptor.intercept(makeExecutionContext(makeRequest()), next),
      ),
    ).resolves.toEqual({ created: true });
    expect(cacheService.get).toHaveBeenCalledTimes(1);
    expect(next.handle).toHaveBeenCalledTimes(1);
  });
});
