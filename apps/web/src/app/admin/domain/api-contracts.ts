/**
 * A costura.
 *
 * Este é o único arquivo de `admin/` que aponta para fora da pasta, e ele existe
 * para que essa dependência seja um lugar em vez de trinta linhas de `import`
 * espalhadas pelos serviços.
 *
 * O que passa por aqui é de dois tipos, e nenhum é do lojista:
 *
 * - `ApiClientService`, `toHttpParams` e `apiErrorMessage` são encanamento
 *   HTTP. Não sabem de lojista nem de operador; sabem de `baseUrl`, de query
 *   string e do envelope de erro.
 * - Os `type` são DTOs da API. Um pagamento tem uma forma só, e ela é definida
 *   pelo backend — redeclarar essa forma aqui não desacoplaria nada, só criaria
 *   uma segunda cópia livre para divergir em silêncio do contrato de verdade.
 *
 * O que deliberadamente NÃO passa por aqui: peça de `visitor/` e qualquer
 * serviço com estado do lojista (`StoreService`, `AuthService`). Esses o admin
 * tem os seus, em `admin/ui` e `admin/services`.
 *
 * Quando o admin virar `apps/admin`, é este arquivo que quebra — e só ele. O
 * conserto é apontá-lo para um pacote compartilhado (`packages/api-contracts`,
 * provavelmente) em vez de para `../../core`.
 */
export { ApiClientService } from '../../core/services/api-client.service';
export { toHttpParams } from '../../core/http/list-query';
export { createIdempotencyKey } from '../../core/http/idempotency-key';
export { apiErrorMessage } from '../../core/http/api-error-message';
export { centsToReaisText, parseReaisToCents } from '../../core/money/reais';
// A data prevista da Liberação é dia de Brasília, e o console a escreve igual.
export { brasiliaDate } from '../../core/date/brasilia';

export type {
  GetPaymentTimelineResponseDto,
  PaymentObject,
  RefundObject,
} from '../../core/models/payment';
// Valor, e não só tipo: é um enum, e comparar status pede os membros.
export { PaymentStatus } from '../../core/models/payment';
// O método e a Bandeira com as mesmas palavras do console do lojista.
export {
  cardLabel,
  isCardDecline,
  paymentMethodLabel,
  type CardBrand,
  type PaymentMethod,
} from '../../core/models/payment-method';
// A Condição comercial tem as mesmas linhas para quem a muda e para quem a lê.
export {
  COMMERCIAL_TERMS_METHODS,
  type CommercialTerms,
  type CommercialTermsMethod,
  type MethodTerms,
} from '../../core/models/commercial-terms';
export type { WebhookConfig, WebhookLog } from '../../core/models/webhook';
export type { TransactionObject } from '../../core/models/transaction';
export type { BankAccount } from '../../core/models/bank-account';
export type { Withdrawal, WithdrawalPolicy } from '../../core/models/withdrawal';
export type { Account } from '../../core/models/account';
export type { ApiEnvironment } from '../../core/models/environment';
// A Disputa tem uma forma só, a da API; o status e o motivo com as mesmas
// palavras do console do lojista.
export {
  DISPUTE_STATUS_LABEL,
  disputeReasonLabel,
  type DisputeDecider,
  type DisputeDecision,
  type DisputeEvidence,
  type DisputeReason,
  type DisputeStatus,
  type DisputeView,
} from '../../core/models/dispute';
