import { Module } from '@nestjs/common';
import {
  CreateAlertConfigUseCase,
  DeleteAlertConfigUseCase,
  GetAlertConfigUseCase,
  ListAlertConfigsUseCase,
  ListAlertDeliveryLogsUseCase,
  RetryAlertDeliveryLogUseCase,
  TestAlertConfigUseCase,
  UpdateAlertConfigUseCase,
} from '@hockpay/core';
import {
  DiscordAlertSenderService,
  EncryptionService,
} from '@hockpay/infrastructure';
import { provideUseCase } from '../../common/provide-use-case';
import { AlertController } from './alert.controller';
import { RequireStoreGuard } from '../auth/guards/require-store.guard';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { AuthModule } from '../auth/auth.module';
import { ApiKeyModule } from '../api-key/api-key.module';

/**
 * Alert Module
 *
 * Repositorios, EncryptionService e DiscordAlertSenderService vem do
 * InfrastructureModule global.
 */
@Module({
  imports: [AuthModule, ApiKeyModule],
  controllers: [AlertController],
  providers: [
    CombinedAuthGuard,
    RequireStoreGuard,

    provideUseCase(CreateAlertConfigUseCase, [
      'IAlertConfigRepository',
      EncryptionService,
    ]),
    provideUseCase(ListAlertConfigsUseCase, ['IAlertConfigRepository']),
    provideUseCase(GetAlertConfigUseCase, ['IAlertConfigRepository']),
    provideUseCase(UpdateAlertConfigUseCase, [
      'IAlertConfigRepository',
      EncryptionService,
    ]),
    provideUseCase(DeleteAlertConfigUseCase, ['IAlertConfigRepository']),
    provideUseCase(TestAlertConfigUseCase, [
      'IAlertConfigRepository',
      'IAlertDeliveryLogRepository',
      DiscordAlertSenderService,
      EncryptionService,
    ]),
    provideUseCase(ListAlertDeliveryLogsUseCase, [
      'IAlertDeliveryLogRepository',
      'IAlertConfigRepository',
    ]),
    provideUseCase(RetryAlertDeliveryLogUseCase, [
      'IAlertDeliveryLogRepository',
      'IAlertConfigRepository',
      DiscordAlertSenderService,
      EncryptionService,
    ]),
  ],
})
export class AlertModule {}
