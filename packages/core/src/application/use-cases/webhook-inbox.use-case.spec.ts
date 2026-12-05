import { Environment } from '../../domain/value-objects/environment.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebhookConfigNotFoundError } from '../../domain/errors/webhook-config-not-found.error';
import { WebhookConfig } from '../../domain/entities/webhook-config.entity';
import { CreateWebhookInboxUseCase } from './create-webhook-inbox.use-case';
import {
  ReceiveWebhookInboxEventUseCase,
  WEBHOOK_INBOX_MAX_INVALID_EVENTS_PER_CONFIG,
} from './receive-webhook-inbox-event.use-case';

describe('Webhook inbox use cases', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates an internal receiver webhook config', async () => {
    const webhookConfigRepository = {
      save: vi.fn(),
    };
    const useCase = new CreateWebhookInboxUseCase(
      webhookConfigRepository as any,
      {
        generate: vi.fn().mockReturnValue('abc123abc123abc123abc123abc123ab'),
      } as any,
      {
        encrypt: vi.fn((value: string) => `encrypted:${value}`),
      } as any,
    );

    const result = await useCase.execute({
      storeId: 'store-1',
      environment: Environment.TEST,
      baseUrl: 'http://localhost:3000/',
    });

    expect(result.plainSecret).toBe('whsec_abc123abc123abc123abc123abc123ab');
    expect(result.webhookConfig.url).toBe(
      `http://localhost:3000/api/v1/dev/webhook-inbox/${result.webhookConfig.id}`,
    );
    expect(result.webhookConfig.events).toContain('payment.confirmed');
    expect(webhookConfigRepository.save).toHaveBeenCalledTimes(1);
  });

  it('stores a received inbox event with trace IDs when the signature is valid', async () => {
    const config = WebhookConfig.reconstitute({
      id: 'config-1',
      storeId: 'store-1',
      environment: Environment.TEST,
      url: 'http://localhost:3000/api/v1/dev/webhook-inbox/config-1',
      secret: 'encrypted-secret',
      prefix: 'whsec_test',
      events: ['payment.confirmed'],
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const webhookInboxEventRepository = {
      save: vi.fn(),
    };
    const payload = {
      id: 'outbox-1',
      type: 'payment.confirmed',
      data: {
        id: 'payment-1',
      },
    };

    const useCase = new ReceiveWebhookInboxEventUseCase(
      {
        findById: vi.fn().mockResolvedValue(config),
      } as any,
      webhookInboxEventRepository as any,
      {
        verify: vi.fn(
          (_secret: string, _payload: unknown, _timestamp: number, signature: string) =>
            signature === 'sha256=valid',
        ),
      } as any,
      {
        decrypt: vi.fn().mockReturnValue('plain-secret'),
      } as any,
    );

    vi.useFakeTimers();
    vi.setSystemTime(new Date(1770000000 * 1000 + 30_000));

    const result = await useCase.execute({
      configId: 'config-1',
      payload,
      headers: {
        'x-hockpay-signature': 'sha256=valid',
        'x-hockpay-timestamp': '1770000000',
        'x-hockpay-webhook-id': 'delivery-1',
        'x-request-id': 'req-1',
      },
    });

    expect(result.event.signatureValid).toBe(true);
    expect(result.event.storeId).toBe('store-1');
    expect(result.event.outboxEventId).toBe('outbox-1');
    expect(result.event.paymentId).toBe('payment-1');
    expect(result.event.deliveryId).toBe('delivery-1');
    expect(webhookInboxEventRepository.save).toHaveBeenCalledTimes(1);
  });

  describe('signature checks', () => {
    const inboxConfig = (url = 'http://localhost:3000/api/v1/dev/webhook-inbox/config-1') =>
      WebhookConfig.reconstitute({
        id: 'config-1',
        storeId: 'store-1',
        environment: Environment.TEST,
        url,
        secret: 'encrypted-secret',
        prefix: 'whsec_test',
        events: ['payment.confirmed'],
        isActive: true,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      });

    const makeUseCase = (config: WebhookConfig) => {
      const repository = { save: vi.fn(), deleteInvalidBeyond: vi.fn() };
      const verify = vi.fn().mockReturnValue(true);
      const useCase = new ReceiveWebhookInboxEventUseCase(
        { findById: vi.fn().mockResolvedValue(config) } as any,
        repository as any,
        { verify, sign: vi.fn() } as any,
        { decrypt: vi.fn().mockReturnValue('plain-secret') } as any,
      );
      return { useCase, repository, verify };
    };

    const headers = (timestamp: number) => ({
      'x-hockpay-signature': 'sha256=whatever',
      'x-hockpay-timestamp': String(timestamp),
    });

    it('verifies through the constant-time port method, not a string comparison', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(1770000000 * 1000));
      const { useCase, verify } = makeUseCase(inboxConfig());

      await useCase.execute({ configId: 'config-1', payload: {}, headers: headers(1770000000) });

      expect(verify).toHaveBeenCalledWith('plain-secret', {}, 1770000000, 'sha256=whatever');
    });

    it('marks a correctly signed but stale delivery as invalid (replay)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date((1770000000 + 6 * 60) * 1000));
      const { useCase } = makeUseCase(inboxConfig());

      const result = await useCase.execute({
        configId: 'config-1',
        payload: {},
        headers: headers(1770000000),
      });

      expect(result.event.signatureValid).toBe(false);
    });

    it('keeps only the diagnostic headers of an invalid delivery and caps how many stay', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(1770000000 * 1000));
      const { useCase, repository, verify } = makeUseCase(inboxConfig());
      verify.mockReturnValue(false);

      const result = await useCase.execute({
        configId: 'config-1',
        payload: {},
        headers: {
          ...headers(1770000000),
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-1',
          cookie: 'session=abc',
          'x-anything': 'x'.repeat(4000),
        },
      });

      expect(result.event.signatureValid).toBe(false);
      expect(result.event.requestHeaders).toEqual({
        'x-hockpay-signature': 'sha256=whatever',
        'x-hockpay-timestamp': '1770000000',
        'content-type': 'application/json',
        'x-request-id': 'req-1',
      });
      expect(repository.deleteInvalidBeyond).toHaveBeenCalledWith(
        'config-1',
        WEBHOOK_INBOX_MAX_INVALID_EVENTS_PER_CONFIG,
      );
    });

    it('keeps the headers of a valid delivery and prunes nothing', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(1770000000 * 1000));
      const { useCase, repository } = makeUseCase(inboxConfig());

      const result = await useCase.execute({
        configId: 'config-1',
        payload: {},
        headers: { ...headers(1770000000), 'user-agent': 'HockPay-Webhook/1.0' },
      });

      expect(result.event.signatureValid).toBe(true);
      expect(result.event.requestHeaders?.['user-agent']).toBe('HockPay-Webhook/1.0');
      expect(repository.deleteInvalidBeyond).not.toHaveBeenCalled();
    });

    it('refuses an active config that is not an inbox', async () => {
      const { useCase, repository } = makeUseCase(inboxConfig('https://merchant.example/hook'));

      await expect(
        useCase.execute({ configId: 'config-1', payload: {}, headers: headers(1770000000) }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);
      expect(repository.save).not.toHaveBeenCalled();
    });
  });
});
