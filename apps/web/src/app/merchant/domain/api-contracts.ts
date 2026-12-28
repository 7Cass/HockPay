/**
 * A costura.
 *
 * Este é o único arquivo de `merchant/` que aponta para fora da pasta, e ele
 * existe para que essa dependência seja um lugar em vez de trinta linhas de
 * `import` espalhadas pelas telas. O teste de fronteira (`boundary.spec.ts`)
 * falha se qualquer outro arquivo daqui importar de fora.
 *
 * É a mesma costura que `admin/domain/api-contracts.ts` — e pela mesma razão.
 * O que passa por aqui é de três tipos:
 *
 * - **encanamento HTTP** (`ApiClientService`, `toHttpParams`,
 *   `createIdempotencyKey`): não sabe de lojista nem de operador; sabe de
 *   `baseUrl`, de query string e do header que a API exige.
 * - **DTOs da API**: um pagamento tem uma forma só, e ela é definida pelo
 *   backend. Redeclarar essa forma aqui não desacoplaria nada — criaria uma
 *   segunda cópia livre para divergir em silêncio do contrato de verdade.
 * - **os serviços de sessão** (`AuthService`, `StoreService`,
 *   `EnvironmentService`), e estes são o que distingue esta costura da do
 *   admin. A mesa tem sessão própria; o lojista **é** a sessão que `core/`
 *   guarda hoje. Eles atravessam a costura de propósito e **em caráter
 *   temporário**: o plano era trazê-los para `merchant/data/session` na fatia
 *   7, que fechou sem isso. Enquanto `core/guards` e o login usarem os mesmos
 *   serviços, a mudança é de casa, não de dono; quando acontecer, estas três
 *   linhas somem daqui.
 *
 * O que deliberadamente NÃO passa: peça de `visitor/` ou de `admin/`.
 * Essas o console tem as suas, em `merchant/ui`.
 *
 * A costura cresce por fatia. Só entra aqui o que a fatia em curso precisa —
 * uma lista de reexports que adivinha o futuro envelhece sem ninguém notar.
 */

/* ── Encanamento HTTP ─────────────────────────────────────────────────────── */
export { ApiClientService } from '../../core/services/api-client.service';
export { toHttpParams } from '../../core/http/list-query';
export { createIdempotencyKey } from '../../core/http/idempotency-key';

/* ── Dinheiro ─────────────────────────────────────────────────────────────
   O parser estrito que substituiu o que lia `10.50` como R$ 1.050,00. Ele mora
   em `core/` desde `2026-09-11`, e as duas superfícies usam o mesmo. */
export { centsToReaisText, parseReaisToCents } from '../../core/money/reais';

/* ── Data ─────────────────────────────────────────────────────────────────────
   A data prevista da Liberação é dia de Brasília, e a mesa a escreve igual. */
export { brasiliaDate, brasiliaDayMonth, isBrasiliaTodayOrPast } from '../../core/date/brasilia';

/* ── Sessão (temporário; ver o cabeçalho) ─────────────────────────────────── */
export { AuthService } from '../../core/services/auth.service';
export { StoreService, type Store, type StoreLiveStatus } from '../../core/services/store.service';
export { EnvironmentService } from '../../core/services/environment.service';
export type { ApiEnvironment } from '../../core/models/environment';

/* ── DTOs da API ──────────────────────────────────────────────────────────── */
export type {
  ListPaymentsQueryDto,
  ListPaymentsResponseDto,
  PaymentLineItem,
  PaymentObject,
} from '../../core/models/payment';
// Valor, e não só tipo: é um enum, e comparar status pede os membros.
export { PaymentStatus } from '../../core/models/payment';
// O método e a Bandeira com as mesmas palavras da mesa.
export {
  cardBrandLabel,
  cardLabel,
  isCardDecline,
  paymentMethodLabel,
  type CardBrand,
  type PaymentMethod,
} from '../../core/models/payment-method';
// As linhas da Condição comercial, na mesma ordem em que a mesa as muda.
export { COMMERCIAL_TERMS_METHODS, type MethodTerms } from '../../core/models/commercial-terms';
export type { TransactionObject, TransactionType } from '../../core/models/transaction';
// O status e o motivo da Disputa com as mesmas palavras da mesa.
export {
  DISPUTE_STATUS_LABEL,
  disputeReasonLabel,
  type DisputeEvidenceInput,
  type DisputeReason,
  type DisputeStatus,
  type DisputeView,
  type ListDisputesResponse,
  type PaymentDisputeSummary,
} from '../../core/models/dispute';
export type { Withdrawal, WithdrawalPolicy, WithdrawalStatus } from '../../core/models/withdrawal';
export type { PixKeyType } from '../../core/models/bank-account';
export type { Account, NextRelease } from '../../core/models/account';
export type { WebhookCircuit, WebhookDeliveryStatus, WebhookLog } from '../../core/models/webhook';
