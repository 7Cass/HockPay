import { describe, expect, it } from 'vitest';
import { WebhookConfig } from '../../domain/entities/webhook-config.entity';
import { WebhookLog } from '../../domain/entities/webhook-log.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { WebhookConfigNotFoundError } from '../../domain/errors/webhook-config-not-found.error';
import { ListWebhookConfigsUseCase } from './list-webhook-configs.use-case';
import { GetWebhookConfigUseCase } from './get-webhook-config.use-case';
import { UpdateWebhookConfigUseCase } from './update-webhook-config.use-case';
import { DeleteWebhookConfigUseCase } from './delete-webhook-config.use-case';
import { TestWebhookConfigUseCase } from './test-webhook-config.use-case';
import { ListWebhookLogsUseCase } from './list-webhook-logs.use-case';
import { RetryWebhookLogUseCase } from './retry-webhook-log.use-case';
import { ListWebhookInboxEventsUseCase } from './list-webhook-inbox-events.use-case';
import { CreateWebhookConfigUseCase } from './create-webhook-config.use-case';
import { CreateWebhookInboxUseCase } from './create-webhook-inbox.use-case';

/**
 * Uma chave TEST e uma chave LIVE da mesma loja sao dois mundos: nenhuma rota
 * de webhook deixa uma enxergar ou mexer no destino da outra.
 */
describe('Webhook configs por ambiente', () => {
  const STORE_ID = 'store-1';

  function makeConfig(id: string, environment: Environment) {
    return WebhookConfig.reconstitute({
      id,
      storeId: STORE_ID,
      environment,
      url: `https://${id}.example/webhook`,
      secret: `encrypted-${id}`,
      prefix: 'whsec_test12',
      events: ['payment.confirmed'],
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  /** Banco em memoria: cumpre o contrato do repositorio, filtro incluso. */
  function makeConfigRepository(configs: WebhookConfig[]) {
    const rows = new Map(configs.map((config) => [config.id, config]));
    return {
      rows,
      save: async (config: WebhookConfig) => {
        rows.set(config.id, config);
      },
      update: async (config: WebhookConfig) => {
        rows.set(config.id, config);
      },
      findById: async (id: string) => rows.get(id) ?? null,
      findByStoreId: async (storeId: string, environment: Environment | 'ALL') =>
        [...rows.values()].filter(
          (config) =>
            config.storeId === storeId &&
            (environment === 'ALL' || config.environment === environment),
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

  function makeLog(id: string, configId: string) {
    return WebhookLog.reconstitute({
      id,
      configId,
      eventType: 'payment.confirmed',
      payload: { id: `evt-${id}` },
      responseStatus: 500,
      responseBody: 'failed',
      attempt: 1,
      maxAttempts: 5,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  }

  function makeLogRepository(logs: WebhookLog[]) {
    const rows = new Map(logs.map((log) => [log.id, log]));
    const ofConfig = (configId: string) =>
      [...rows.values()].filter((log) => log.configId === configId);
    return {
      rows,
      save: async (log: WebhookLog) => {
        rows.set(log.id, log);
      },
      update: async (log: WebhookLog) => {
        rows.set(log.id, log);
      },
      findById: async (id: string) => rows.get(id) ?? null,
      findByConfigId: async (configId: string) => ofConfig(configId),
      countByConfigId: async (configId: string) => ofConfig(configId).length,
    };
  }

  /** O lado de fora: o que saiu pela rede, em ordem. */
  function makeSender() {
    const sent: string[] = [];
    return {
      sent,
      send: async (url: string) => {
        sent.push(url);
        return { success: true, statusCode: 200, body: 'ok' };
      },
    };
  }

  const hmacSigner = { sign: () => 'sha256=signature', verify: () => true };
  const tokenGenerator = { generate: () => 'abc123abc123abc123abc123abc123ab' };
  const encryption = {
    encrypt: (value: string) => `encrypted:${value}`,
    decrypt: (value: string) => `plain:${value}`,
  };

  function makeWorld() {
    const testConfig = makeConfig('config-test', Environment.TEST);
    const liveConfig = makeConfig('config-live', Environment.LIVE);
    const configRepository = makeConfigRepository([testConfig, liveConfig]);
    const logRepository = makeLogRepository([
      makeLog('log-test', testConfig.id),
      makeLog('log-live', liveConfig.id),
    ]);
    return {
      configRepository,
      logRepository,
      sender: makeSender(),
      configIdOf: { TEST: testConfig.id, LIVE: liveConfig.id },
      logIdOf: { TEST: 'log-test', LIVE: 'log-live' },
    };
  }

  const directions = [
    { caller: Environment.TEST, other: Environment.LIVE },
    { caller: Environment.LIVE, other: Environment.TEST },
  ];

  describe.each(directions)('chave $caller', ({ caller, other }) => {
    it('lista so os configs do proprio ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new ListWebhookConfigsUseCase(configRepository);

      const result = await useCase.execute({ storeId: STORE_ID, environment: caller });

      expect(result.webhookConfigs.map((config) => config.id)).toEqual([configIdOf[caller]]);
    });

    it('le o config do outro ambiente como inexistente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new GetWebhookConfigUseCase(configRepository);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);
    });

    it('nao troca a URL nem desativa o config do outro ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new UpdateWebhookConfigUseCase(configRepository);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
          url: 'https://attacker.example/webhook',
          isActive: false,
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);

      const untouched = configRepository.rows.get(configIdOf[other])!;
      expect(untouched.url).toBe(`https://${configIdOf[other]}.example/webhook`);
      expect(untouched.isActive).toBe(true);
    });

    it('nao apaga o config do outro ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const useCase = new DeleteWebhookConfigUseCase(configRepository);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);

      expect(configRepository.rows.has(configIdOf[other])).toBe(true);
    });

    it('nao dispara o teste para a URL do config do outro ambiente', async () => {
      const { configRepository, logRepository, sender, configIdOf } = makeWorld();
      const useCase = new TestWebhookConfigUseCase(
        configRepository as any,
        logRepository as any,
        sender as any,
        hmacSigner as any,
        encryption as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);

      expect(sender.sent).toEqual([]);
    });

    it('nao le os logs do config do outro ambiente', async () => {
      const { configRepository, logRepository, configIdOf } = makeWorld();
      const useCase = new ListWebhookLogsUseCase(logRepository as any, configRepository);

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);
    });

    it('sem configId, lista so os logs dos configs do proprio ambiente', async () => {
      const { configRepository, logRepository, logIdOf } = makeWorld();
      const useCase = new ListWebhookLogsUseCase(logRepository as any, configRepository);

      const result = await useCase.execute({ storeId: STORE_ID, environment: caller });

      expect(result.logs.map((log) => log.id)).toEqual([logIdOf[caller]]);
    });

    it('nao reenvia uma entrega do config do outro ambiente', async () => {
      const { configRepository, logRepository, sender, configIdOf, logIdOf } = makeWorld();
      const useCase = new RetryWebhookLogUseCase(
        logRepository as any,
        configRepository as any,
        sender as any,
        hmacSigner as any,
        encryption as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
          logId: logIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);

      expect(sender.sent).toEqual([]);
    });

    it('nao le os eventos recebidos pela inbox do outro ambiente', async () => {
      const { configRepository, configIdOf } = makeWorld();
      const inboxEventRepository = {
        findByConfigId: async () => [],
        countByConfigId: async () => 0,
      };
      const useCase = new ListWebhookInboxEventsUseCase(
        inboxEventRepository as any,
        configRepository as any,
      );

      await expect(
        useCase.execute({
          storeId: STORE_ID,
          environment: caller,
          configId: configIdOf[other],
        }),
      ).rejects.toBeInstanceOf(WebhookConfigNotFoundError);
    });

    it('cria o config no proprio ambiente: o outro ambiente nao o enxerga', async () => {
      const { configRepository } = makeWorld();
      const create = new CreateWebhookConfigUseCase(
        configRepository as any,
        tokenGenerator as any,
        encryption as any,
      );
      const list = new ListWebhookConfigsUseCase(configRepository);

      const { webhookConfig } = await create.execute({
        storeId: STORE_ID,
        environment: caller,
        url: 'https://new.example/webhook',
        events: ['payment.confirmed'],
      });

      const seenByCaller = await list.execute({ storeId: STORE_ID, environment: caller });
      const seenByOther = await list.execute({ storeId: STORE_ID, environment: other });
      expect(seenByCaller.webhookConfigs.map((config) => config.id)).toContain(webhookConfig.id);
      expect(seenByOther.webhookConfigs.map((config) => config.id)).not.toContain(webhookConfig.id);
    });

    it('cria a inbox no proprio ambiente: o outro ambiente nao o enxerga', async () => {
      const { configRepository } = makeWorld();
      const create = new CreateWebhookInboxUseCase(
        configRepository as any,
        tokenGenerator as any,
        encryption as any,
      );
      const list = new ListWebhookConfigsUseCase(configRepository);

      const { webhookConfig } = await create.execute({
        storeId: STORE_ID,
        environment: caller,
        baseUrl: 'http://localhost:3000',
      });

      const seenByCaller = await list.execute({ storeId: STORE_ID, environment: caller });
      const seenByOther = await list.execute({ storeId: STORE_ID, environment: other });
      expect(seenByCaller.webhookConfigs.map((config) => config.id)).toContain(webhookConfig.id);
      expect(seenByOther.webhookConfigs.map((config) => config.id)).not.toContain(webhookConfig.id);
    });
  });
});
