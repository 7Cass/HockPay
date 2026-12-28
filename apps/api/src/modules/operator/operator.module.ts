import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  CreateOperatorUseCase,
  CreateRefundUseCase,
  DecideDisputeUseCase,
  GetDisputeForOperatorUseCase,
  ListDisputesForOperatorUseCase,
  CreateWithdrawalUseCase,
  DecideLiveEnablementUseCase,
  GetAccountUseCase,
  GetPaymentTimelineUseCase,
  GetStoreForOperatorUseCase,
  GetWithdrawalPolicyUseCase,
  ListBankAccountsUseCase,
  ListPaymentsUseCase,
  ListStoresForOperatorUseCase,
  ListStoreSuspicionsUseCase,
  ListTransactionsUseCase,
  ListWebhookConfigsUseCase,
  ListWebhookLogsUseCase,
  GetOperatorUseCase,
  ListOperatorAuditLogsUseCase,
  ListOpenSuspicionsUseCase,
  ResolveSuspicionUseCase,
  OperatorLoginUseCase,
  OperatorLogoutUseCase,
  OperatorCreateRefundUseCase,
  OperatorCreateWithdrawalUseCase,
  OperatorRefreshTokenUseCase,
  UpdateCommercialTermsUseCase,
  WithdrawalPolicy,
} from '@hockpay/core';
import { OperatorAuthController } from './operator-auth.controller';
import { OperatorController } from './operator.controller';
import { OperatorStoreController } from './operator-store.controller';
import { OperatorStoreReadController } from './operator-store-read.controller';
import { OperatorStoreMoneyController } from './operator-store-money.controller';
import { OperatorSuspicionController } from './operator-suspicion.controller';
import { OperatorDisputeController } from './operator-dispute.controller';
import { OperatorAuthGuard } from './guards/operator-auth.guard';
import { PasswordHasherService } from 'src/infra/services/password-hasher.service';
import { OperatorJwtService } from 'src/infra/services/operator-jwt.service';
import { TokenGeneratorService } from 'src/infra/services/token-generator.service';
import { provideUseCase } from 'src/common/provide-use-case';
import { WEBHOOK_CIRCUIT_BREAKER } from '../../infra/webhook-circuit-breaker.provider';

/**
 * Operator Module
 *
 * The operator surface: a principal of its own, authenticated by its own
 * cookie and secret, with an append-only audit trail.
 *
 * The desk has two powers over a store -- opening and closing LIVE, and setting
 * its commercial condition -- and neither can be exercised without a reason and
 * a trail line written in the same transaction. It also reads any store's data
 * to investigate a case, reusing the merchant surface's own use cases rather
 * than growing a parallel read path.
 *
 * Since `2026-09-09` it also moves money for a store, and that is the point of
 * the suspension rule rather than an exception to it: a store the desk closed
 * stops withdrawing and refunding on its own, and this is the way its balance
 * still gets out. That surface lives in its own controller, because writing to
 * the ledger costs an idempotency key and a trail line that deciding about a
 * store does not.
 *
 * Since `2026-12-06` it also lists the Suspicions the risk engine raises
 * (docs/adr/0011), in a controller of its own, apart from the LIVE queue.
 *
 * Since `2026-12-11` it also works the Disputas of every store and decides
 * the ones UNDER_REVIEW (docs/adr/0015), in a controller of its own.
 */
@Module({
  imports: [ConfigModule],
  controllers: [
    OperatorAuthController,
    OperatorController,
    OperatorStoreController,
    OperatorStoreReadController,
    OperatorStoreMoneyController,
    OperatorSuspicionController,
    OperatorDisputeController,
  ],
  providers: [
    OperatorAuthGuard,

    provideUseCase(OperatorLoginUseCase, [
      'IUnitOfWork',
      PasswordHasherService,
      OperatorJwtService,
      TokenGeneratorService,
    ]),
    provideUseCase(OperatorRefreshTokenUseCase, [
      'IUnitOfWork',
      OperatorJwtService,
      TokenGeneratorService,
    ]),
    provideUseCase(OperatorLogoutUseCase, ['IUnitOfWork']),
    provideUseCase(GetOperatorUseCase, ['IUnitOfWork']),
    provideUseCase(ListOperatorAuditLogsUseCase, ['IUnitOfWork']),
    provideUseCase(ListStoresForOperatorUseCase, ['IUnitOfWork']),
    provideUseCase(DecideLiveEnablementUseCase, ['IUnitOfWork']),
    provideUseCase(UpdateCommercialTermsUseCase, ['IUnitOfWork']),
    provideUseCase(GetStoreForOperatorUseCase, ['IUnitOfWork']),
    // The store's own Suspicions, a sub-read of the detail.
    provideUseCase(ListStoreSuspicionsUseCase, ['IUnitOfWork']),
    // What the risk engine raised. The engine itself runs in the worker; the
    // desk reads and resolves its Suspicions.
    provideUseCase(ListOpenSuspicionsUseCase, ['IUnitOfWork']),
    provideUseCase(ResolveSuspicionUseCase, ['IUnitOfWork']),
    // The Disputas of every store. Deciding closes through the same path the
    // simulation and the deadline take, plus the reason and the trail line.
    provideUseCase(ListDisputesForOperatorUseCase, ['IUnitOfWork']),
    provideUseCase(GetDisputeForOperatorUseCase, ['IUnitOfWork']),
    provideUseCase(DecideDisputeUseCase, ['IUnitOfWork']),

    // Moving money for a store. The desk does not own a ledger path: these are
    // the merchant's own use cases, wrapped by an operator use case that adds
    // the reason and the trail line inside the same transaction.
    WithdrawalPolicy,
    provideUseCase(CreateWithdrawalUseCase, ['IUnitOfWork', WithdrawalPolicy]),
    provideUseCase(CreateRefundUseCase, ['IUnitOfWork']),
    provideUseCase(OperatorCreateWithdrawalUseCase, [
      'IUnitOfWork',
      CreateWithdrawalUseCase,
    ]),
    provideUseCase(OperatorCreateRefundUseCase, [
      'IUnitOfWork',
      CreateRefundUseCase,
    ]),

    // Cross-merchant reads. These are the merchant surface's own use cases,
    // wired here with the same ports: the operator sees exactly what the
    // merchant sees, of a store they choose.
    provideUseCase(ListPaymentsUseCase, ['IPaymentRepository']),
    provideUseCase(GetPaymentTimelineUseCase, [
      'IPaymentRepository',
      'IReceiptRepository',
      'IRefundRepository',
      'ICheckoutSessionRepository',
      'ITransactionRepository',
      'IWebhookLogRepository',
    ]),
    provideUseCase(GetAccountUseCase, [
      'IAccountRepository',
      'IPaymentRepository',
    ]),
    provideUseCase(ListTransactionsUseCase, [
      'ITransactionRepository',
      'IAccountRepository',
    ]),
    // Where a withdrawal by the desk can go. Without it the desk would withdraw
    // to a destination id pasted from somewhere else.
    provideUseCase(ListBankAccountsUseCase, ['IBankAccountRepository']),
    // What the desk's withdrawal sheet warns with: the same policy instance the
    // withdrawal above refuses with, and the account's own day.
    provideUseCase(GetWithdrawalPolicyUseCase, [
      'IAccountRepository',
      'IWithdrawalRepository',
      WithdrawalPolicy,
    ]),
    provideUseCase(ListWebhookConfigsUseCase, [
      'IWebhookConfigRepository',
      WEBHOOK_CIRCUIT_BREAKER,
    ]),
    provideUseCase(ListWebhookLogsUseCase, [
      'IWebhookLogRepository',
      'IWebhookConfigRepository',
    ]),
    provideUseCase(CreateOperatorUseCase, [
      'IUnitOfWork',
      PasswordHasherService,
    ]),
  ],
  exports: [OperatorAuthGuard, CreateOperatorUseCase],
})
export class OperatorModule {}
