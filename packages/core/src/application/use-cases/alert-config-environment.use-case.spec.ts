import { describe, expect, it } from 'vitest';
import { AlertConfig } from '../../domain/entities/alert-config.entity';
import {
  AlertDeliveryLog,
  AlertDeliveryStatus,
} from '../../domain/entities/alert-delivery-log.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { AlertConfigNotFoundError } from '../../domain/errors/alert-config-not-found.error';
import { CreateAlertConfigUseCase } from './create-alert-config.use-case';
import { ListAlertConfigsUseCase } from './list-alert-configs.use-case';
import { GetAlertConfigUseCase } from './get-alert-config.use-case';
import { UpdateAlertConfigUseCase } from './update-alert-config.use-case';
import { DeleteAlertConfigUseCase } from './delete-alert-config.use-case';
import { TestAlertConfigUseCase } from './test-alert-config.use-case';
import { ListAlertDeliveryLogsUseCase } from './list-alert-delivery-logs.use-case';
import { RetryAlertDeliveryLogUseCase } from './retry-alert-delivery-log.use-case';

/**
 * Uma sessao TEST e uma sessao LIVE da mesma loja sao dois mundos: nenhuma rota
 * de alerta deixa uma enxergar ou mexer no alerta da outra.
 */
describe('Alert configs por ambiente', () => {
  const STORE_ID = 'store-1';

  function makeConfig(id: string, environment: Environment) {
    return AlertConfig.reconstitute({
      id,
      storeId: STORE_ID,
      environment,
      name: `Alerta ${id}`,
      channel: 'discord',
      encryptedConfig: {
        discord: { webhookUrl: `encrypted:https://discord.com/api/webhooks/${id}/token` },
      },
      configPreview: { webhookUrl: `https://discord.com/api/webhooks/${id}/...oken` },
      events: ['payment.confirmed'],
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  /** Banco em memoria: cumpre o contrato do repositorio, filtro incluso. */
  function makeConfigRepository(configs: AlertConfig[]) {
    const rows = new Map(configs.map((config) => [config.id, config]));
    return {
      rows,
      save: async (config: AlertConfig) => {
        rows.set(config.id, config);
      },
      update: async (config: AlertConfig) => {
        rows.set(config.id, config);
      },
      findById: async (id: string) => rows.get(id) ?? null,
      findByStoreId: async (storeId: string, environment: Environment) =>
        [...rows.values()].filter(
          (config) => config.storeId === storeId && config.environment === environment,
        ),
      findActiveForEvent: async (storeId: string, environment: Environment, eventType: string) =>
        [...rows.values()].filter(
          (config) =>
            config.storeId === storeId &&
            config.environment === environment &&
            config.shouldReceiveEvent(eventType),
        ),
      delete: async (id: string) => {
        rows.delete(id);
      },
    };
  }

  function makeLog(id: string, alertConfigId: string) {
    return AlertDeliveryLog.reconstitute({
      id,
      alertConfigId,
      outboxEventId: `evt-${id}`,
      eventType: 'payment.confirmed',
      channel: 'discord',
      status: AlertDeliveryStatus.FAILED,
      payload: { id: `pay-${id}` },
      responseStatus: 500,
      responseBody: 'failed',
      attempt: 1,
      maxAttempts: 5,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  function makeLogRepository(logs: AlertDeliveryLog[]) {
    const rows = new Map(logs.map((log) => [log.id, log]));
    const ofConfig = (alertConfigId: string) =>
      [...rows.values()].filter((log) => log.alertConfigId === alertConfigId);
    return {
      rows,
      save: async (log: AlertDeliveryLog) => {
        rows.set(log.id, log);
      },
      update: async (log: AlertDeliveryLog) => {
        rows.set(log.id, log);
      },
      findById: async (id: string) => rows.get(id) ?? null,
      findByAlertConfigId: async (alertConfigId: string) => ofConfig(alertConfigId),
      findByAlertConfigIdAndOutboxEventId: async (alertConfigId: string, outboxEventId: string) =>
        ofConfig(alertConfigId).find((log) => log.outboxEventId === outboxEventId) ?? null,
      countByAlertConfigId: async (alertConfigId: string) => ofConfig(alertConfigId).length,
    };
  }

  /** O lado de fora: para que canal saiu cada mensagem, em ordem. */
  function makeSender() {
    const sent: string[] = [];
    return {
      sent,
      send: async (input: { decryptedConfig: { discord: { webhookUrl: string } } }) => {
        sent.push(input.decryptedConfig.discord.webhookUrl);
        return { success: true, statusCode: 200, body: 'ok' };
      },
    };
  }

  function makeWorld() {
    const testConfig = makeConfig('alert-test', Environment.TEST);
    const liveConfig = makeConfig('alert-live', Environment.LIVE);
    return {
      configRepository: makeConfigRepository([testConfig, liveConfig]),
      logRepository: makeLogRepository([
        makeLog('log-test', testConfig.id),
        makeLog('log-live', liveConfig.id),
      ]),
      sender: makeSender(),
      configIdOf: { TEST: testConfig.id, LIVE: liveConfig.id },
      logIdOf: { TEST: 'log-test', LIVE: 'log-live' },
    };
  }

  const encryption = {
    encrypt: (value: string) => `encrypted:${value}`,
    decrypt: (value: string) => value.replace(/^encrypted:/, ''),
  };

  const directions = [
    { caller: Environment.TEST, other: Environment.LIVE },
    { caller: Environment.LIVE, other: Environment.TEST },
  ];

  describe.each(directions)('sessao $caller', ({ caller, other }) => {
    it('lista so os alertas do proprio ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new ListAlertConfigsUseCase(configRepository as any);

      const result = await useCase.execute({ storeId: STORE_ID, environment: caller });

      expect(result.alertConfigs.map((config) => config.id)).toEqual([configIdOf[caller]]);
    });

    it('le o alerta do outro ambiente como inexistente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new GetAlertConfigUseCase(configRepository as any);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);
    });

    it('nao troca o destino, os eventos nem desativa o alerta do outro ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new UpdateAlertConfigUseCase(configRepository as any, encryption as any);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
          discord: { webhookUrl: 'https://discord.com/api/webhooks/attacker/token' },
          events: ['payment.failed'],
          isActive: false,
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);

      const untouched = configRepository.rows.get(configIdOf[other])!;
      expect(untouched.encryptedConfig.discord.webhookUrl).toBe(
        `encrypted:https://discord.com/api/webhooks/${configIdOf[other]}/token`,
      );
      expect(untouched.events).toEqual(['payment.confirmed']);
      expect(untouched.isActive).toBe(true);
    });

    it('nao apaga o alerta do outro ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new DeleteAlertConfigUseCase(configRepository as any);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);

      expect(configRepository.rows.has(configIdOf[other])).toBe(true);
    });

    it('nao dispara o teste para o canal do alerta do outro ambiente', async () => {
      const { configRepository, logRepository, sender, configIdOf } = makeWorld();
      const useCase = new TestAlertConfigUseCase(
        configRepository as any,
        logRepository as any,
        sender as any,
        encryption as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);

      expect(sender.sent).toEqual([]);
    });

    it('nao le o historico de entregas do alerta do outro ambiente', async () => {
      const { configRepository, logRepository, configIdOf } = makeWorld();
      const useCase = new ListAlertDeliveryLogsUseCase(
        logRepository as any,
        configRepository as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);
    });

    it('nao reenvia uma entrega do alerta do outro ambiente', async () => {
      const { configRepository, logRepository, sender, configIdOf, logIdOf } = makeWorld();
      const useCase = new RetryAlertDeliveryLogUseCase(
        logRepository as any,
        configRepository as any,
        sender as any,
        encryption as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
          logId: logIdOf[other],
        }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);

      expect(sender.sent).toEqual([]);
      expect(logRepository.rows.get(logIdOf[other])!.attempt).toBe(1);
    });

    it('cria o alerta no proprio ambiente: o outro ambiente nao o enxerga', async () => {
      const { configRepository } = makeWorld();
      const create = new CreateAlertConfigUseCase(configRepository as any, encryption as any);
      const list = new ListAlertConfigsUseCase(configRepository as any);
      const get = new GetAlertConfigUseCase(configRepository as any);

      const { alertConfig } = await create.execute({
        storeId: STORE_ID,
        environment: caller,
        name: 'Novo',
        channel: 'discord',
        discord: { webhookUrl: 'https://discord.com/api/webhooks/1234567890/abcdefghijkl' },
        events: ['payment.confirmed'],
      } as any);

      const seenByCaller = await list.execute({ storeId: STORE_ID, environment: caller });
      const seenByOther = await list.execute({ storeId: STORE_ID, environment: other });
      expect(seenByCaller.alertConfigs.map((config) => config.id)).toContain(alertConfig.id);
      expect(seenByOther.alertConfigs.map((config) => config.id)).not.toContain(alertConfig.id);
      await expect(
        get.execute({ storeId: STORE_ID, environment: other, configId: alertConfig.id }),
      ).rejects.toBeInstanceOf(AlertConfigNotFoundError);
    });
  });
});
