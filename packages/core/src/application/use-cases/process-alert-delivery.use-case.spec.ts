import { describe, expect, it, vi } from 'vitest';
import { AlertConfig } from '../../domain/entities/alert-config.entity';
import { OutboxEvent, OutboxEventStatus } from '../../domain/entities/outbox-event.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { InternalInvariantError } from '../../domain/errors/internal-invariant.error';
import { ProcessAlertDeliveryUseCase } from './process-alert-delivery.use-case';

describe('ProcessAlertDeliveryUseCase: ambiente do evento', () => {
  function makeConfig(id: string, environment: Environment) {
    return AlertConfig.reconstitute({
      id,
      storeId: 'store-1',
      environment,
      name: `Alerta ${id}`,
      channel: 'discord',
      encryptedConfig: { discord: { webhookUrl: `https://discord.com/api/webhooks/${id}/token` } },
      configPreview: { webhookUrl: `https://discord.com/api/webhooks/${id}/...oken` },
      events: ['payment.confirmed'],
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  function makePaymentEvent(environment: Environment) {
    return OutboxEvent.create({
      aggregateType: 'Payment',
      aggregateId: 'payment-1',
      eventType: 'payment.confirmed',
      storeId: 'store-1',
      environment,
      payload: { id: 'payment-1', amount: 1000, environment },
    });
  }

  /** Um alerta de cada ambiente na mesma loja; o repositorio filtra como o banco. */
  function makeDispatcher(event: OutboxEvent) {
    const configs = [
      makeConfig('alert-test', Environment.TEST),
      makeConfig('alert-live', Environment.LIVE),
    ];
    const sent: string[] = [];
    const savedLogs: string[] = [];
    const outboxRepository = { findById: vi.fn().mockResolvedValue(event), update: vi.fn() };
    const alertConfigRepository = {
      findActiveForEvent: async (storeId: string, environment: Environment, eventType: string) =>
        configs.filter(
          (config) =>
            config.storeId === storeId &&
            config.environment === environment &&
            config.shouldReceiveEvent(eventType),
        ),
    };
    const alertLogRepository = {
      findByAlertConfigIdAndOutboxEventId: async () => null,
      save: async (log: { alertConfigId: string }) => {
        savedLogs.push(log.alertConfigId);
      },
      update: async () => undefined,
    };
    const sender = {
      send: async (input: { decryptedConfig: { discord: { webhookUrl: string } } }) => {
        sent.push(input.decryptedConfig.discord.webhookUrl);
        return { success: true, statusCode: 200, body: 'ok' };
      },
    };
    const useCase = new ProcessAlertDeliveryUseCase(
      outboxRepository as any,
      alertConfigRepository as any,
      alertLogRepository as any,
      sender,
      { encrypt: (value: string) => value, decrypt: (value: string) => value },
    );
    return { useCase, sent, savedLogs, outboxRepository };
  }

  it.each([
    [Environment.LIVE, 'https://discord.com/api/webhooks/alert-live/token'],
    [Environment.TEST, 'https://discord.com/api/webhooks/alert-test/token'],
  ])('evento %s so dispara o alerta do mesmo ambiente', async (environment, expectedUrl) => {
    const event = makePaymentEvent(environment);
    const { useCase, sent } = makeDispatcher(event);

    const result = await useCase.execute({ eventId: event.id });

    expect(sent).toEqual([expectedUrl]);
    expect(result.delivered).toBe(1);
  });

  it.each([
    ['sem ambiente', {}],
    ['com ambiente desconhecido', { environment: 'SANDBOX' }],
  ])('evento %s nao dispara alerta nenhum e falha com erro explicito', async (_label, extra) => {
    // Linha gravada antes de o ambiente ser obrigatorio, ou um produtor com
    // bug: nenhum dos dois pode virar aviso para um palpite. Como no webhook,
    // o job falha, o BullMQ esgota as tentativas e ele cai na DLQ.
    const event = OutboxEvent.reconstitute({
      id: 'outbox-sem-ambiente',
      aggregateType: 'Payment',
      aggregateId: 'payment-1',
      eventType: 'payment.confirmed',
      version: 1,
      payload: { id: 'payment-1', storeId: 'store-1', ...extra },
      status: OutboxEventStatus.DISPATCHED,
      retryCount: 0,
      maxRetries: 5,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const { useCase, sent, savedLogs, outboxRepository } = makeDispatcher(event);

    const outcome = useCase.execute({ eventId: event.id });
    await expect(outcome).rejects.toThrow(/environment/i);
    await expect(outcome).rejects.toBeInstanceOf(InternalInvariantError);

    expect(sent).toEqual([]);
    expect(savedLogs).toEqual([]);
    expect(outboxRepository.update).not.toHaveBeenCalled();
  });
});
