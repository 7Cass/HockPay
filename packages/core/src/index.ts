// Domain - Entities
export * from './domain/entities/merchant.entity';
export * from './domain/entities/refresh-token.entity';
export * from './domain/entities/operator.entity';
export * from './domain/entities/operator-refresh-token.entity';
export * from './domain/entities/operator-audit-log.entity';
export * from './domain/entities/api-key.entity';
export * from './domain/entities/store.entity';
export * from './domain/entities/customer.entity';
export * from './domain/entities/product.entity';
export * from './domain/entities/line-item.entity';
export * from './domain/entities/payment.entity';
export * from './domain/entities/pix-charge.entity';
export * from './domain/entities/payment-link.entity';
export * from './domain/entities/outbox-event.entity';
export * from './domain/entities/webhook-config.entity';
export * from './domain/entities/webhook-log.entity';
export * from './domain/entities/webhook-inbox-event.entity';
export * from './domain/entities/alert-config.entity';
export * from './domain/entities/alert-delivery-log.entity';
export * from './domain/entities/account.entity';
export * from './domain/entities/transaction.entity';
export * from './domain/entities/idempotency-key.entity';
export * from './domain/entities/checkout-session.entity';
export * from './domain/entities/receipt.entity';
export * from './domain/entities/refund.entity';
export * from './domain/entities/withdrawal.entity';
export * from './domain/entities/suspicion.entity';
export * from './domain/entities/dispute.entity';

// Domain - Read models: derived views, never persisted.
export * from './domain/read-models/payment-attempt';

// Domain - Policies: the risk rules are read only inside core, by the sweep.
// The card authorization runs inside create payment; only its shapes leave,
// and so does the count of card attempts the payments port returns.
export type { CardInput } from './domain/policies/card-authorization.policy';
export type { CardAttemptCount } from './domain/policies/decline-rate-rule.policy';
// What the dashboard port returns: the ledger sums per transaction type.
export type { LedgerMovementByType } from './domain/policies/balance-movement.policy';
// The worker asks this policy what to do with a failed payout attempt.
export { decideWithdrawalRetry } from './domain/policies/withdrawal-retry.policy';
// The demo seed backdates a confirmation and has to move the expected date along.
export { expectedReleaseDate } from './domain/policies/release-date.policy';

// Domain - Enums
export * from './domain/enums/payment-status.enum';
export * from './domain/enums/card-brand.enum';

// Domain - Value Objects
export * from './domain/value-objects/email.vo';
export * from './domain/value-objects/document.vo';
export * from './domain/value-objects/environment.vo';
export * from './domain/value-objects/store-live-status.vo';
export * from './domain/value-objects/commercial-terms.vo';
export * from './domain/value-objects/time-range.vo';

// Domain - Constants
export * from './domain/constants/event-catalog';
export * from './application/services/event-catalog-examples';
export * from './application/services/event-catalog-doc';
export * from './domain/constants/webhook-events';
export * from './domain/constants/alert-events';
export * from './domain/constants/receipt-events';
export * from './domain/constants/money-limits';
export * from './domain/constants/test-cards';

// Domain - Errors
export * from './domain/errors/domain-error';
export * from './domain/errors/internal-invariant.error';
export * from './domain/errors/invalid-email.error';
export * from './domain/errors/invalid-document.error';
export * from './domain/errors/customer-document-required.error';
export * from './domain/errors/merchant-already-exists.error';
export * from './domain/errors/merchant-not-found.error';
export * from './domain/errors/invalid-credentials.error';
export * from './domain/errors/token-expired.error';
export * from './domain/errors/invalid-refresh-token.error';
export * from './domain/errors/refresh-token-not-found.error';
export * from './domain/errors/refresh-token-revoked.error';
export * from './domain/errors/merchant-inactive.error';
export * from './domain/errors/operator-inactive.error';
export * from './domain/errors/operator-not-found.error';
export * from './domain/errors/operator-already-exists.error';
export * from './domain/errors/api-key-not-found.error';
export * from './domain/errors/api-key-revoked.error';
export * from './domain/errors/invalid-api-key-format.error';
export * from './domain/errors/store-not-found.error';
export * from './domain/errors/store-inactive.error';
export * from './domain/errors/store-live-not-enabled.error';
export * from './domain/errors/invalid-store-live-status-transition.error';
export * from './domain/errors/invalid-commercial-terms.error';
export * from './domain/errors/operator-decision-reason-required.error';
export * from './domain/errors/invalid-suspicion-transition.error';
export * from './domain/errors/suspicion-not-found.error';
export * from './domain/errors/suspicion-already-open.error';
export * from './domain/errors/dispute-not-found.error';
export * from './domain/errors/dispute-not-open.error';
export * from './domain/errors/dispute-not-under-review.error';
export * from './domain/errors/invalid-dispute-transition.error';
export * from './domain/errors/invalid-dispute-reason.error';
export * from './domain/errors/invalid-dispute-evidence.error';
export * from './domain/errors/payment-not-disputable.error';
export * from './domain/errors/payment-already-disputed.error';
export * from './domain/errors/payment-disputed.error';
export * from './domain/errors/no-current-store.error';
export * from './domain/errors/slug-already-exists.error';
export * from './domain/errors/invalid-slug-format.error';
export * from './domain/errors/customer-not-found.error';
export * from './domain/errors/customer-already-exists.error';
export * from './domain/errors/document-already-in-use.error';
export * from './domain/errors/customer-identity-conflict.error';
export * from './domain/errors/invalid-payment-amount.error';
export * from './domain/errors/unsupported-payment-method.error';
export * from './domain/errors/invalid-card.error';
export * from './domain/errors/unknown-test-card.error';
export * from './domain/errors/invalid-checkout-payment-methods.error';
export * from './domain/errors/payment-method-not-accepted.error';
export * from './domain/errors/card-payment-already-decided.error';
export * from './domain/errors/invalid-payment-status.error';
export * from './domain/errors/payment-not-found.error';
export * from './domain/errors/payment-expired.error';
export * from './domain/errors/external-id-already-exists.error';
export * from './domain/errors/account-not-found.error';
export * from './domain/errors/webhook-delivery-failed.error';
export * from './domain/errors/payment-not-confirmed.error';
export * from './domain/errors/pix-charge-not-open.error';
export * from './domain/errors/webhook-config-not-found.error';
export * from './domain/errors/webhook-log-not-found.error';
export * from './domain/errors/invalid-webhook-events.error';
export * from './domain/errors/invalid-webhook-url.error';
export * from './domain/errors/alert-config-not-found.error';
export * from './domain/errors/alert-delivery-log-not-found.error';
export * from './domain/errors/invalid-alert-channel.error';
export * from './domain/errors/invalid-alert-events.error';
export * from './domain/errors/invalid-alert-config.error';
export * from './domain/errors/live-environment-not-allowed.error';
export * from './domain/errors/receipt-not-found.error';
export * from './domain/errors/invalid-refund-amount.error';
export * from './domain/errors/invalid-refund-status.error';
export * from './domain/errors/checkout-session-not-found.error';
export * from './domain/errors/checkout-session-expired.error';
export * from './domain/errors/checkout-session-invalid-status.error';
export * from './domain/errors/bank-account-holder-mismatch.error';
export * from './domain/errors/unauthorized-bank-account-access.error';
export * from './domain/errors/receipt-already-cancelled.error';
export * from './domain/errors/invalid-simulation-action.error';
export * from './domain/errors/payment-link-not-found.error';
export * from './domain/errors/payment-link-invalid-expiration.error';
export * from './domain/errors/payment-link-unavailable.error';
export * from './domain/errors/payment-link-cannot-be-cancelled.error';
export * from './domain/errors/bank-account-not-found.error';
export * from './domain/errors/bank-account-in-use.error';
export * from './domain/errors/bank-account-not-verified.error';
export * from './domain/errors/insufficient-withdrawal-balance.error';
export * from './domain/errors/invalid-withdrawal-amount.error';
export * from './domain/errors/invalid-withdrawal-status.error';
export * from './domain/errors/withdrawal-limit-exceeded.error';
export * from './domain/errors/withdrawal-not-found.error';
export * from './domain/errors/product-not-found.error';
export * from './domain/errors/product-external-id-already-exists.error';
export * from './domain/errors/product-unavailable.error';
export * from './domain/errors/invalid-line-items.error';
export * from './domain/errors/invalid-product.error';

// Bank Account
export * from './domain/entities/bank-account.entity';
export * from './domain/repositories/bank-account.repository.interface';
export * from './domain/errors/invalid-balance.error';

// Domain - Repository Interfaces
export * from './domain/repositories/merchant.repository.interface';
export * from './domain/repositories/refresh-token.repository.interface';
export * from './domain/repositories/operator.repository.interface';
export * from './domain/repositories/operator-refresh-token.repository.interface';
export * from './domain/repositories/operator-audit-log.repository.interface';
export * from './domain/repositories/api-key.repository.interface';
export * from './domain/repositories/store.repository.interface';
export * from './domain/repositories/customer.repository.interface';
export * from './domain/repositories/product.repository.interface';
export * from './domain/repositories/payment.repository.interface';
export * from './domain/repositories/pix-charge.repository.interface';
export * from './domain/repositories/payment-link.repository.interface';
export * from './domain/repositories/outbox.repository.interface';
export * from './domain/repositories/outbox-writer.repository.interface';
export * from './domain/repositories/outbox-reader.repository.interface';
export * from './domain/repositories/webhook-config.repository.interface';
export * from './domain/repositories/webhook-log.repository.interface';
export * from './domain/repositories/webhook-inbox-event.repository.interface';
export * from './domain/repositories/alert-config.repository.interface';
export * from './domain/repositories/alert-delivery-log.repository.interface';
export * from './domain/repositories/account.repository.interface';
export * from './domain/repositories/transaction.repository.interface';
export * from './domain/repositories/idempotency-key.repository.interface';
export * from './domain/repositories/unit-of-work.interface';
export * from './domain/repositories/checkout-session.repository.interface';
export * from './domain/repositories/receipt.repository.interface';
export * from './domain/repositories/refund.repository.interface';
export * from './domain/repositories/withdrawal.repository.interface';
export * from './domain/repositories/suspicion.repository.interface';
export * from './domain/repositories/dispute.repository.interface';

// Application - Ports
export * from './application/ports/password-hasher.port';
export * from './application/ports/jwt-service.port';
export * from './application/ports/token-generator.port';
export * from './application/ports/operator-jwt-service.port';
export * from './application/ports/slug-generator.port';
export * from './application/ports/pix-qr-code-generator.port';
export * from './application/ports/expiration-queue.port';
export * from './application/ports/webhook-queue.port';
export * from './application/ports/webhook-sender.port';
export * from './application/ports/alert-queue.port';
export * from './application/ports/alert-sender.port';
export * from './application/ports/hmac-signer.port';
export * from './application/ports/idempotency-cache.port';
export * from './application/ports/encryption.port';
export * from './application/ports/webhook-circuit-breaker.port';

// Application - Services
export * from './application/services/fee-policy.service';
export type { NextRelease } from './application/services/next-release';
export * from './application/services/offset-page';
export * from './application/services/pix-merchant-city';
export * from './application/services/line-item-resolver.service';
// So a numeracao das tentativas: o repositorio de Payment Link a usa.
export { enrichPaymentAttempts } from './application/services/payment-attempt-context.service';
export * from './application/services/public-payment-view';
// The desk's money routes check the store with it before reserving the key.
export { requireStore } from './application/services/require-store';
export * from './application/services/webhook-payload-builder.service';
export * from './application/services/webhook-url-policy.service';
export * from './application/services/withdrawal-policy.service';

// Application - Use Cases
export * from './application/use-cases/operator-login.use-case';
export * from './application/use-cases/operator-refresh-token.use-case';
export * from './application/use-cases/operator-logout.use-case';
export * from './application/use-cases/get-operator.use-case';
export * from './application/use-cases/list-operator-audit-logs.use-case';
export * from './application/use-cases/list-open-suspicions.use-case';
export * from './application/use-cases/list-store-suspicions.use-case';
export * from './application/use-cases/resolve-suspicion.use-case';
export * from './application/use-cases/open-dispute.use-case';
export * from './application/use-cases/open-scheduled-dispute.use-case';
export * from './application/use-cases/lose-overdue-dispute.use-case';
export * from './application/use-cases/submit-dispute-evidence.use-case';
export * from './application/use-cases/simulate-dispute-outcome.use-case';
export * from './application/use-cases/get-dispute.use-case';
export * from './application/use-cases/list-disputes.use-case';
export * from './application/use-cases/list-disputes-for-operator.use-case';
export * from './application/use-cases/get-dispute-for-operator.use-case';
export * from './application/use-cases/decide-dispute.use-case';
export type {
  DeskDisputeStoreSummary,
  DeskDisputeView,
  DisputePaymentSummary,
  DisputeView,
} from './application/services/dispute-view';
export * from './application/use-cases/risk-sweep.use-case';
export * from './application/use-cases/list-stores-for-operator.use-case';
export * from './application/use-cases/decide-live-enablement.use-case';
export * from './application/use-cases/update-commercial-terms.use-case';
export * from './application/use-cases/operator-create-withdrawal.use-case';
export * from './application/use-cases/operator-create-refund.use-case';
export * from './application/use-cases/get-store-for-operator.use-case';
export * from './application/use-cases/request-live-enablement.use-case';
export * from './application/use-cases/create-operator.use-case';
export * from './application/use-cases/create-merchant.use-case';
export * from './application/use-cases/get-merchant.use-case';
export * from './application/use-cases/get-current-merchant.use-case';
export * from './application/use-cases/login.use-case';
export * from './application/use-cases/refresh-token.use-case';
export * from './application/use-cases/logout.use-case';
export * from './application/use-cases/create-api-key.use-case';
export * from './application/use-cases/list-api-keys.use-case';
export * from './application/use-cases/revoke-api-key.use-case';
export * from './application/use-cases/validate-api-key.use-case';
export * from './application/use-cases/switch-store.use-case';
export * from './application/use-cases/switch-environment.use-case';
export * from './application/use-cases/create-store.use-case';
export * from './application/use-cases/update-store-profile.use-case';
export * from './application/use-cases/list-stores.use-case';
export * from './application/use-cases/create-customer.use-case';
export * from './application/use-cases/list-customers.use-case';
export * from './application/use-cases/get-customer.use-case';
export * from './application/use-cases/get-customer-by-id.use-case';
export * from './application/use-cases/update-customer.use-case';
export * from './application/use-cases/create-product.use-case';
export * from './application/use-cases/list-products.use-case';
export * from './application/use-cases/get-product.use-case';
export * from './application/use-cases/update-product.use-case';
export * from './application/use-cases/create-payment.use-case';
export * from './application/use-cases/create-payment-link.use-case';
export * from './application/use-cases/list-payment-links.use-case';
export * from './application/use-cases/get-payment-link.use-case';
export * from './application/use-cases/cancel-payment-link.use-case';
export * from './application/use-cases/open-payment-link.use-case';
export * from './application/use-cases/pay-payment-link.use-case';
export * from './application/use-cases/fail-payment-link.use-case';
export * from './application/use-cases/get-payment.use-case';
export * from './application/use-cases/get-payment-timeline.use-case';
export * from './application/use-cases/list-payments.use-case';
export * from './application/use-cases/confirm-payment.use-case';
export {
  ExpirePaymentUseCase,
  type IExpirePaymentInput,
  type IExpirePaymentOutput,
} from './application/use-cases/expire-payment.use-case';
export * from './application/use-cases/fail-payment.use-case';
export * from './application/use-cases/release-payment.use-case';
export * from './application/use-cases/process-webhook.use-case';
export * from './application/use-cases/cleanup-logs.use-case';
export * from './application/use-cases/create-webhook-config.use-case';
export * from './application/use-cases/create-webhook-inbox.use-case';
export * from './application/use-cases/list-webhook-configs.use-case';
export * from './application/use-cases/get-webhook-config.use-case';
export * from './application/use-cases/update-webhook-config.use-case';
export * from './application/use-cases/delete-webhook-config.use-case';
export * from './application/use-cases/test-webhook-config.use-case';
export * from './application/use-cases/list-webhook-logs.use-case';
export * from './application/use-cases/list-webhook-inbox-events.use-case';
export * from './application/use-cases/receive-webhook-inbox-event.use-case';
export * from './application/use-cases/retry-webhook-log.use-case';
export * from './application/use-cases/create-alert-config.use-case';
export * from './application/use-cases/list-alert-configs.use-case';
export * from './application/use-cases/get-alert-config.use-case';
export * from './application/use-cases/update-alert-config.use-case';
export * from './application/use-cases/delete-alert-config.use-case';
export * from './application/use-cases/test-alert-config.use-case';
export * from './application/use-cases/list-alert-delivery-logs.use-case';
export * from './application/use-cases/retry-alert-delivery-log.use-case';
export * from './application/use-cases/process-alert-delivery.use-case';
export * from './application/use-cases/create-checkout-session.use-case';
export * from './application/use-cases/get-checkout-session.use-case';
export * from './application/use-cases/fulfill-checkout-session.use-case';
export * from './application/use-cases/list-customer-history-payments.use-case';
export * from './application/use-cases/get-customer-history-payment.use-case';
export * from './application/use-cases/list-customer-history-receipts.use-case';
export * from './application/use-cases/get-customer-history-receipt.use-case';
export * from './application/use-cases/simulate-checkout-payment.use-case';
export * from './application/use-cases/get-account.use-case';
export * from './application/use-cases/list-transactions.use-case';
export * from './application/use-cases/get-dashboard-overview.use-case';
export * from './application/use-cases/create-bank-account.use-case';
export {
  ListBankAccountsUseCase,
  type BankAccountWithUsage,
} from './application/use-cases/list-bank-accounts.use-case';
export * from './application/use-cases/delete-bank-account.use-case';
export * from './application/use-cases/set-default-bank-account.use-case';
export * from './application/use-cases/get-receipt.use-case';
export * from './application/use-cases/list-receipts.use-case';
export * from './application/use-cases/create-refund.use-case';
export {
  CreateWithdrawalUseCase,
  type ICreateWithdrawalInput,
  type ICreateWithdrawalOutput,
} from './application/use-cases/create-withdrawal.use-case';
export * from './application/use-cases/get-withdrawal-policy.use-case';
export * from './application/use-cases/list-withdrawals.use-case';
export * from './application/use-cases/get-withdrawal.use-case';
export * from './application/use-cases/claim-processable-withdrawals.use-case';
export * from './application/use-cases/mark-withdrawal-processing.use-case';
export * from './application/use-cases/complete-withdrawal.use-case';
export * from './application/use-cases/fail-withdrawal.use-case';
export * from './application/use-cases/record-withdrawal-processing-error.use-case';
