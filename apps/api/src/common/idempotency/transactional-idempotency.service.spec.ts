import { ConflictException } from '@nestjs/common';
import { Environment, IdempotencyReservationStatus } from '@hockpay/core';
import { TransactionalIdempotencyService } from './transactional-idempotency.service';
import { createIdempotencyFingerprint } from './idempotency-fingerprint';

describe('TransactionalIdempotencyService', () => {
  function makeService(reservation: any) {
    const repos = {
      idempotencyKeyRepository: {
        reserve: jest.fn().mockResolvedValue(reservation),
        complete: jest.fn().mockResolvedValue(undefined),
      },
    };
    const unitOfWork = {
      execute: jest.fn((work) => work(repos)),
    };
    const cacheService = {
      set: jest.fn().mockResolvedValue(undefined),
    };

    return {
      service: new TransactionalIdempotencyService(
        unitOfWork,
        cacheService as any,
      ),
      repos,
      unitOfWork,
      cacheService,
    };
  }

  const input = {
    idempotencyKey: 'idem-1',
    storeId: 'store-1',
    environment: Environment.TEST,
    method: 'post',
    path: '/api/v1/payments',
    body: { amount: 1000 },
    responseStatus: 201,
  };

  it('reserves the key, runs the operation, completes the record, and caches after commit', async () => {
    const { service, repos, cacheService } = makeService({
      status: IdempotencyReservationStatus.RESERVED,
      key: { id: 'db-idem-1' },
    });
    const operation = jest.fn().mockResolvedValue({ payment: { id: 'pay-1' } });

    const result = await service.execute({
      ...input,
      operation,
    });

    expect(repos.idempotencyKeyRepository.reserve).toHaveBeenCalledWith({
      key: 'idem-1',
      storeId: 'store-1',
      environment: Environment.TEST,
      requestMethod: 'POST',
      requestPath: '/api/v1/payments',
      requestHash: expect.any(String),
      ttlSeconds: undefined,
    });
    expect(operation).toHaveBeenCalledWith(repos, undefined);
    expect(repos.idempotencyKeyRepository.complete).toHaveBeenCalledWith(
      'db-idem-1',
      { payment: { id: 'pay-1' } },
      201,
    );
    expect(cacheService.set).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        requestMethod: 'POST',
        requestPath: '/api/v1/payments',
        responseBody: { payment: { id: 'pay-1' } },
        responseStatus: 201,
      }),
      undefined,
    );
    expect(result).toEqual({
      body: { payment: { id: 'pay-1' } },
      status: 201,
      replayed: false,
    });
  });

  it('replays a completed reservation without running the operation', async () => {
    const { service, repos } = makeService({
      status: IdempotencyReservationStatus.REPLAY,
      key: {
        responseBody: { payment: { id: 'pay-1' } },
        responseStatus: 201,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const operation = jest.fn();

    const result = await service.execute({
      ...input,
      operation,
    });

    expect(operation).not.toHaveBeenCalled();
    expect(repos.idempotencyKeyRepository.complete).not.toHaveBeenCalled();
    expect(result).toEqual({
      body: { payment: { id: 'pay-1' } },
      status: 201,
      replayed: true,
    });
  });

  it('records the fingerprint the interceptor computed from the raw body (C46)', async () => {
    const { service, repos } = makeService({
      status: IdempotencyReservationStatus.RESERVED,
      key: { id: 'db-idem-1' },
    });
    const rawFingerprint = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/checkout-sessions',
      body: { items: [{ productId: 'p1', quantity: '2' }] },
    });

    await service.execute({
      ...input,
      path: '/api/v1/checkout-sessions',
      // O DTO ja transformado: quantity virou numero.
      body: { items: [{ productId: 'p1', quantity: 2 }] },
      fingerprint: rawFingerprint,
      operation: jest.fn().mockResolvedValue({ ok: true }),
    });

    expect(repos.idempotencyKeyRepository.reserve).toHaveBeenCalledWith(
      expect.objectContaining({ requestHash: rawFingerprint.requestHash }),
    );
  });

  it('recaches a replay only for what is left of the record (C50)', async () => {
    const { service, cacheService } = makeService({
      status: IdempotencyReservationStatus.REPLAY,
      key: {
        responseBody: { payment: { id: 'pay-1' } },
        responseStatus: 201,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await service.execute({
      ...input,
      ttlSeconds: 86_400,
      operation: jest.fn(),
    });

    const ttl = cacheService.set.mock.calls[0][2];
    expect(ttl).toBeGreaterThan(50);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('rejects a reused key with a different fingerprint before running the operation', async () => {
    const { service } = makeService({
      status: IdempotencyReservationStatus.CONFLICT,
      key: {},
    });
    const operation = jest.fn();

    await expect(
      service.execute({
        ...input,
        operation,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects an existing pending key before running the operation', async () => {
    const { service } = makeService({
      status: IdempotencyReservationStatus.IN_PROGRESS,
      key: {},
    });
    const operation = jest.fn();

    await expect(
      service.execute({
        ...input,
        operation,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(operation).not.toHaveBeenCalled();
  });

  it('runs the precondition in the same transaction, before reserving the key', async () => {
    const { service, repos } = makeService({
      status: IdempotencyReservationStatus.RESERVED,
      key: { id: 'db-idem-1' },
    });
    const calls: string[] = [];
    repos.idempotencyKeyRepository.reserve.mockImplementation(async () => {
      calls.push('reserve');
      return {
        status: IdempotencyReservationStatus.RESERVED,
        key: { id: 'db-idem-1' },
      };
    });
    const precondition = jest.fn(async () => {
      calls.push('precondition');
    });

    await service.execute({
      ...input,
      precondition,
      operation: jest.fn().mockResolvedValue({ ok: true }),
    });

    expect(precondition).toHaveBeenCalledWith(repos);
    expect(calls).toEqual(['precondition', 'reserve']);
  });

  // O que a precondicao leu (a loja da mesa) chega a operacao, que nao
  // precisa ler de novo.
  it('hands what the precondition read to the operation', async () => {
    const { service, repos } = makeService({
      status: IdempotencyReservationStatus.RESERVED,
      key: { id: 'db-idem-1' },
    });
    const store = { id: 'store-1' };
    const operation = jest.fn().mockResolvedValue({ ok: true });

    await service.execute({
      ...input,
      precondition: jest.fn().mockResolvedValue(store),
      operation,
    });

    expect(operation).toHaveBeenCalledWith(repos, store);
  });

  it('reserves nothing and runs nothing when the precondition refuses', async () => {
    const { service, repos, cacheService } = makeService({
      status: IdempotencyReservationStatus.RESERVED,
      key: { id: 'db-idem-1' },
    });
    const refusal = new Error('store not found');
    const operation = jest.fn();

    await expect(
      service.execute({
        ...input,
        precondition: jest.fn().mockRejectedValue(refusal),
        operation,
      }),
    ).rejects.toBe(refusal);

    expect(repos.idempotencyKeyRepository.reserve).not.toHaveBeenCalled();
    expect(operation).not.toHaveBeenCalled();
    expect(cacheService.set).not.toHaveBeenCalled();
  });
});
