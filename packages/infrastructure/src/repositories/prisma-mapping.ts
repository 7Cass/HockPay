/**
 * Fronteira de tipos entre o dominio (`@hockpay/core`) e o client do Prisma.
 *
 * Os repositorios usavam `as any` nos dois sentidos, e o cast escondia
 * justamente o que deveria quebrar a compilacao: enum do dominio e enum do
 * banco saindo de sincronia. Este modulo concentra as unicas conversoes
 * nao verificadas, cada uma com o motivo, e prova em tempo de compilacao o
 * que da para provar.
 *
 * Sentido dominio -> Prisma: um string enum do TS ja e atribuivel a union de
 * literais do Prisma, entao escrita nao precisa de cast nenhum.
 *
 * Sentido Prisma -> dominio: a union de literais nao e atribuivel ao enum do
 * TS. `enumFromPrisma` faz essa conversao, e so compila quando os dois lados
 * tem exatamente o mesmo conjunto de valores.
 */
import {
  CardBrand,
  CustomerCollectionMode,
  DisputeDecider,
  DisputeReason,
  DisputeStatus,
  Environment,
  IdempotencyKeyStatus,
  InternalInvariantError,
  OPERATOR_AUDIT_ACTION,
  OperatorAuditAction,
  OutboxEventStatus,
  PaymentMethod,
  PaymentStatus,
  PixChargeStatus,
  PixKeyType,
  ReceiptStatus,
  RefundStatus,
  SessionStatus,
  StoreLiveStatus,
  SuspicionReference,
  SuspicionStatus,
  SuspicionType,
  TransactionType,
  WebhookDeliveryStatus,
  WithdrawalStatus,
} from '@hockpay/core';
import { Prisma, type $Enums } from '@hockpay/database';

/** `true` so quando A e B sao exatamente o mesmo conjunto de literais. */
type SameValues<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/**
 * Conversor Prisma -> dominio para um enum. O argumento so aceita `true`
 * quando `${Domain}` e `Prisma` coincidem; um valor novo em um lado e nao no
 * outro vira erro de compilacao aqui, e nao estado invalido em runtime.
 */
function enumFromPrisma<Domain extends string, PrismaEnum extends string>(
  _sameValues: SameValues<`${Domain}`, PrismaEnum>,
): (value: PrismaEnum) => Domain {
  // Seguro pela prova acima: todo valor do Prisma e um valor do dominio.
  return (value) => value as string as Domain;
}

export const toDomainEnvironment = enumFromPrisma<Environment, $Enums.Environment>(true);
export const toDomainPaymentStatus = enumFromPrisma<PaymentStatus, $Enums.PaymentStatus>(true);
export const toDomainCardBrand = enumFromPrisma<CardBrand, $Enums.CardBrand>(true);
export const toDomainPaymentMethod = enumFromPrisma<PaymentMethod, $Enums.PaymentMethod>(true);
export const toDomainPixChargeStatus = enumFromPrisma<PixChargeStatus, $Enums.PixChargeStatus>(
  true,
);
export const toDomainSessionStatus = enumFromPrisma<SessionStatus, $Enums.SessionStatus>(true);
export const toDomainCustomerCollectionMode = enumFromPrisma<
  CustomerCollectionMode,
  $Enums.CustomerCollectionMode
>(true);
export const toDomainRefundStatus = enumFromPrisma<RefundStatus, $Enums.RefundStatus>(true);
export const toDomainWithdrawalStatus = enumFromPrisma<WithdrawalStatus, $Enums.WithdrawalStatus>(
  true,
);
export const toDomainTransactionType = enumFromPrisma<TransactionType, $Enums.TransactionType>(
  true,
);
export const toDomainPixKeyType = enumFromPrisma<PixKeyType, $Enums.PixKeyType>(true);
export const toDomainStoreLiveStatus = enumFromPrisma<StoreLiveStatus, $Enums.StoreLiveStatus>(
  true,
);
export const toDomainReceiptStatus = enumFromPrisma<ReceiptStatus, $Enums.ReceiptStatus>(true);
export const toDomainWebhookDeliveryStatus = enumFromPrisma<
  WebhookDeliveryStatus,
  $Enums.WebhookDeliveryStatus
>(true);
export const toDomainIdempotencyKeyStatus = enumFromPrisma<
  IdempotencyKeyStatus,
  $Enums.IdempotencyKeyStatus
>(true);
export const toDomainOutboxStatus = enumFromPrisma<OutboxEventStatus, $Enums.OutboxStatus>(true);
export const toDomainSuspicionType = enumFromPrisma<SuspicionType, $Enums.SuspicionType>(true);
export const toDomainSuspicionStatus = enumFromPrisma<SuspicionStatus, $Enums.SuspicionStatus>(
  true,
);
export const toDomainSuspicionReference = enumFromPrisma<
  SuspicionReference,
  $Enums.SuspicionReference
>(true);

export const toDomainDisputeStatus = enumFromPrisma<DisputeStatus, $Enums.DisputeStatus>(true);
export const toDomainDisputeReason = enumFromPrisma<DisputeReason, $Enums.DisputeReason>(true);
export const toDomainDisputeDecider = enumFromPrisma<DisputeDecider, $Enums.DisputeDecider>(true);

const OPERATOR_AUDIT_ACTIONS: ReadonlySet<string> = new Set(Object.values(OPERATOR_AUDIT_ACTION));

/**
 * Coluna `action` da trilha da mesa -> acao do dominio.
 *
 * No banco a coluna e `String`, nao enum: o compilador nao tem o que provar,
 * entao a checagem e em runtime. O vocabulario e fechado de proposito; uma
 * acao que o dominio nao conhece e linha gravada por fora do codigo, e passar
 * adiante sem olhar faria a mesa mostrar e filtrar por algo que nao existe.
 */
export function toDomainOperatorAuditAction(value: string): OperatorAuditAction {
  if (!OPERATOR_AUDIT_ACTIONS.has(value)) {
    throw new InternalInvariantError(`Unknown operator audit action "${value}" in the trail`);
  }
  return value as OperatorAuditAction;
}

/**
 * Valor do dominio -> coluna `Json` do Prisma.
 *
 * O dominio guarda metadata/payload como `Record<string, unknown>` (ou
 * `unknown`), que o TS nao consegue provar serializavel. Quem garante que e
 * JSON e a origem (body HTTP ja parseado, objetos montados pelo proprio
 * dominio). O cast e so de tipo: o valor passa intacto, como passava com o
 * `as any`, inclusive `undefined` (campo omitido).
 */
export function toPrismaJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

/** Igual a `toPrismaJson`, mas `undefined` continua `undefined` no tipo. */
export function toOptionalPrismaJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined ? undefined : toPrismaJson(value);
}

/**
 * Valor opcional do dominio -> coluna `Json?` do Prisma. Em coluna `Json?` o
 * Prisma nao aceita `null` cru: SQL NULL e `Prisma.JsonNull`.
 */
export function toPrismaJsonOrNull(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null || value === undefined ? Prisma.JsonNull : toPrismaJson(value);
}

/**
 * Coluna `Json?` lida do Prisma -> objeto opcional do dominio; SQL NULL vira
 * `undefined`. Mesma ressalva de `toPrismaJson` no sentido contrario: o banco
 * so tem o que o dominio gravou, entao o formato e o do dominio.
 */
export function fromPrismaJsonObject<T extends object = Record<string, unknown>>(
  value: Prisma.JsonValue | null | undefined,
): T | undefined {
  return value === null || value === undefined ? undefined : (value as T);
}

/** Coluna `Json` obrigatoria lida do Prisma -> valor do dominio. */
export function fromPrismaJson<T>(value: Prisma.JsonValue): T {
  return value as T;
}

/**
 * Campo anulavel do dominio -> coluna do Prisma num update. No Prisma,
 * `undefined` quer dizer "nao alterar", entao um campo que o dominio limpou
 * (`= undefined`) ficaria com o valor antigo no banco. `null` grava a limpeza.
 */
export function toNullable<T>(value: T | undefined): T | null {
  return value === undefined ? null : value;
}
