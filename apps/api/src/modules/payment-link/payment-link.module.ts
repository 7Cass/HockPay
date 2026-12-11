import { Module } from '@nestjs/common';
import {
  CancelPaymentLinkUseCase,
  CreatePaymentLinkUseCase,
  FailPaymentLinkUseCase,
  FeePolicy,
  GetPaymentLinkUseCase,
  ListPaymentLinksUseCase,
  OpenPaymentLinkUseCase,
  PayPaymentLinkUseCase,
} from '@hockpay/core';
import { PixQrCodeGeneratorService } from 'src/infra/services/pix-qr-code-generator.service';
import { TokenGeneratorService } from 'src/infra/services/token-generator.service';
import { provideUseCase } from 'src/common/provide-use-case';
import { PaymentModule } from '../payment/payment.module';
import { ApiKeyModule } from '../api-key/api-key.module';
import { AuthModule } from '../auth/auth.module';
import { PaymentLinkController } from './payment-link.controller';

/**
 * Payment Link Module
 *
 * Repositorios e adapters vem do InfrastructureModule global.
 */
@Module({
  imports: [PaymentModule, ApiKeyModule, AuthModule],
  controllers: [PaymentLinkController],
  providers: [
    FeePolicy,

    provideUseCase(
      CreatePaymentLinkUseCase,
      ['IUnitOfWork', TokenGeneratorService, PixQrCodeGeneratorService],
      () => [
        process.env.CHECKOUT_BASE_URL ?? 'http://localhost:3333',
        process.env.PIX_KEY ?? 'test@hockpay.com',
      ],
    ),
    provideUseCase(ListPaymentLinksUseCase, ['IPaymentLinkRepository']),
    provideUseCase(GetPaymentLinkUseCase, ['IPaymentLinkRepository']),
    provideUseCase(CancelPaymentLinkUseCase, ['IUnitOfWork']),
    provideUseCase(OpenPaymentLinkUseCase, ['IPaymentLinkRepository']),
    provideUseCase(PayPaymentLinkUseCase, [
      'IPaymentLinkRepository',
      'IUnitOfWork',
      FeePolicy,
    ]),
    provideUseCase(FailPaymentLinkUseCase, [
      'IPaymentLinkRepository',
      'IUnitOfWork',
      FeePolicy,
    ]),
  ],
})
export class PaymentLinkModule {}
