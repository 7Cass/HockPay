import { Logger, Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/database/prisma.module';
import { PrismaService } from '../../infra/database/prisma.service';

// Repositories
import {
  AccountRepository,
  AlertConfigRepository,
  AlertDeliveryLogRepository,
  DiscordAlertSenderService,
  DisputeRepository,
  EncryptionService,
  getRequiredEnv,
  HmacSignerService,
  IdempotencyKeyRepository,
  OutboxRepository,
  PaymentRepository,
  StoreRepository,
  TransactionRepository,
  UnitOfWork,
  WebhookConfigRepository,
  WebhookHttpClientService,
  WebhookLogRepository,
  WithdrawalRepository,
} from '@hockpay/infrastructure';

// Use Cases
import {
  ProcessWebhookUseCase,
  ProcessAlertDeliveryUseCase,
  ReleasePaymentUseCase,
  CompleteWithdrawalUseCase,
  CleanupLogsUseCase,
  FailWithdrawalUseCase,
  IOutboxRepository,
  IWebhookConfigRepository,
  IWebhookLogRepository,
  IAlertConfigRepository,
  IAlertDeliveryLogRepository,
  IUnitOfWork,
  ClaimProcessableWithdrawalsUseCase,
  MarkWithdrawalProcessingUseCase,
  RecordWithdrawalProcessingErrorUseCase,
  RiskSweepUseCase,
  OpenScheduledDisputeUseCase,
  LoseOverdueDisputeUseCase,
  getWebhookUrlPolicyOptionsForNodeEnv,
  IWebhookCircuitBreakerPort,
} from '@hockpay/core';
import {
  WEBHOOK_CIRCUIT_BREAKER,
  webhookCircuitBreakerProvider,
} from '../../common/webhook-circuit-breaker.provider';

// Token for IExpirationQueuePort (exported for use in QueueModule)
export const EXPIRATION_QUEUE_PORT = 'IExpirationQueuePort';

/**
 * Core Module
 *
 * Wires up all use cases with their dependencies (repositories, services).
 * Note: ExpirePaymentUseCase is provided in QueueModule to avoid circular dependency.
 */
const DEFAULT_WEBHOOK_DELIVERY_TIMEOUT_MS = 30_000;

function webhookDeliveryTimeoutMs(): number {
  const raw = process.env.WEBHOOK_DELIVERY_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_WEBHOOK_DELIVERY_TIMEOUT_MS;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    new Logger('WebhookHttpClientService').warn(
      `WEBHOOK_DELIVERY_TIMEOUT_MS="${raw}" is not a positive integer; falling back to ${DEFAULT_WEBHOOK_DELIVERY_TIMEOUT_MS}.`,
    );
    return DEFAULT_WEBHOOK_DELIVERY_TIMEOUT_MS;
  }

  return parsed;
}

@Module({
  imports: [PrismaModule],
  providers: [
    // Factory providers for shared repositories (from @hockpay/infrastructure)
    {
      provide: 'IPaymentRepository',
      useFactory: (prisma: PrismaService) => new PaymentRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IStoreRepository',
      useFactory: (prisma: PrismaService) => new StoreRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IOutboxRepository',
      useFactory: (prisma: PrismaService) => new OutboxRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IWebhookConfigRepository',
      useFactory: (prisma: PrismaService) => new WebhookConfigRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IWebhookLogRepository',
      useFactory: (prisma: PrismaService) => new WebhookLogRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IAlertConfigRepository',
      useFactory: (prisma: PrismaService) => new AlertConfigRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IAlertDeliveryLogRepository',
      useFactory: (prisma: PrismaService) => new AlertDeliveryLogRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IIdempotencyKeyRepository',
      useFactory: (prisma: PrismaService) => new IdempotencyKeyRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IUnitOfWork',
      useFactory: (prisma: PrismaService) => new UnitOfWork(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IDisputeRepository',
      useFactory: (prisma: PrismaService) => new DisputeRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: 'IWithdrawalRepository',
      useFactory: (prisma: PrismaService) => new WithdrawalRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: AccountRepository,
      useFactory: (prisma: PrismaService) => new AccountRepository(prisma),
      inject: [PrismaService],
    },
    {
      provide: TransactionRepository,
      useFactory: (prisma: PrismaService) => new TransactionRepository(prisma),
      inject: [PrismaService],
    },

    webhookCircuitBreakerProvider,

    // Services
    {
      provide: HmacSignerService,
      useFactory: () => new HmacSignerService(),
    },
    {
      provide: WebhookHttpClientService,
      useFactory: () =>
        new WebhookHttpClientService({
          // Os 30s eram default embutido, sem forma de ajustar. Como e ele que
          // define quanto tempo um destino pendurado ocupa um slot, precisa ser
          // uma decisao de operacao -- e o smoke de isolamento precisa reduzi-lo
          // para provar o comportamento em segundos em vez de minutos.
          timeoutMs: webhookDeliveryTimeoutMs(),
          logger: new Logger(WebhookHttpClientService.name),
          webhookUrlPolicyOptions: getWebhookUrlPolicyOptionsForNodeEnv(process.env.NODE_ENV),
        }),
    },
    {
      provide: EncryptionService,
      useFactory: () => new EncryptionService(getRequiredEnv('ENCRYPTION_KEY')),
    },
    DiscordAlertSenderService,

    // Use Cases
    {
      provide: ProcessWebhookUseCase,
      useFactory: (
        outboxRepository: IOutboxRepository,
        webhookConfigRepository: IWebhookConfigRepository,
        webhookLogRepository: IWebhookLogRepository,
        webhookSender: WebhookHttpClientService,
        hmacSigner: HmacSignerService,
        encryption: EncryptionService,
        circuitBreaker: IWebhookCircuitBreakerPort,
      ) =>
        new ProcessWebhookUseCase(
          outboxRepository,
          webhookConfigRepository,
          webhookLogRepository,
          webhookSender,
          hmacSigner,
          encryption,
          new Logger(ProcessWebhookUseCase.name),
          circuitBreaker,
        ),
      inject: [
        'IOutboxRepository',
        'IWebhookConfigRepository',
        'IWebhookLogRepository',
        WebhookHttpClientService,
        HmacSignerService,
        EncryptionService,
        WEBHOOK_CIRCUIT_BREAKER,
      ],
    },
    {
      provide: ReleasePaymentUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new ReleasePaymentUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: ClaimProcessableWithdrawalsUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new ClaimProcessableWithdrawalsUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: MarkWithdrawalProcessingUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new MarkWithdrawalProcessingUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: CompleteWithdrawalUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new CompleteWithdrawalUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: FailWithdrawalUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new FailWithdrawalUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: RecordWithdrawalProcessingErrorUseCase,
      useFactory: (unitOfWork: IUnitOfWork) =>
        new RecordWithdrawalProcessingErrorUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      // Risk engine (docs/adr/0011): flags only, never acts on the store.
      provide: RiskSweepUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new RiskSweepUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      // The Disputa's clock (docs/adr/0015): system paths, in TEST and LIVE.
      provide: OpenScheduledDisputeUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new OpenScheduledDisputeUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: LoseOverdueDisputeUseCase,
      useFactory: (unitOfWork: IUnitOfWork) => new LoseOverdueDisputeUseCase(unitOfWork),
      inject: ['IUnitOfWork'],
    },
    {
      provide: ProcessAlertDeliveryUseCase,
      useFactory: (
        outboxRepository: IOutboxRepository,
        alertConfigRepository: IAlertConfigRepository,
        alertLogRepository: IAlertDeliveryLogRepository,
        alertSender: DiscordAlertSenderService,
        encryption: EncryptionService,
      ) =>
        new ProcessAlertDeliveryUseCase(
          outboxRepository,
          alertConfigRepository,
          alertLogRepository,
          alertSender,
          encryption,
        ),
      inject: [
        'IOutboxRepository',
        'IAlertConfigRepository',
        'IAlertDeliveryLogRepository',
        DiscordAlertSenderService,
        EncryptionService,
      ],
    },
    {
      provide: CleanupLogsUseCase,
      useFactory: (
        webhookLogRepository: IWebhookLogRepository,
        outboxRepository: IOutboxRepository,
      ) => new CleanupLogsUseCase(webhookLogRepository, outboxRepository),
      inject: ['IWebhookLogRepository', 'IOutboxRepository'],
    },
  ],
  exports: [
    // Repositories (tokens for shared)
    'IPaymentRepository',
    'IStoreRepository',
    'IOutboxRepository',
    'IWebhookConfigRepository',
    'IWebhookLogRepository',
    'IAlertConfigRepository',
    'IAlertDeliveryLogRepository',
    'IIdempotencyKeyRepository',
    'IUnitOfWork',
    'IWithdrawalRepository',
    'IDisputeRepository',
    AccountRepository,
    TransactionRepository,
    // Use Cases
    ProcessWebhookUseCase,
    ProcessAlertDeliveryUseCase,
    ReleasePaymentUseCase,
    ClaimProcessableWithdrawalsUseCase,
    MarkWithdrawalProcessingUseCase,
    CompleteWithdrawalUseCase,
    FailWithdrawalUseCase,
    RecordWithdrawalProcessingErrorUseCase,
    RiskSweepUseCase,
    OpenScheduledDisputeUseCase,
    LoseOverdueDisputeUseCase,
    CleanupLogsUseCase,
  ],
})
export class CoreModule {}
