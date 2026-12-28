import { httpResource } from '@angular/common/http';
import { Signal, inject } from '@angular/core';

import type {
  Account as AccountDto,
  NextRelease,
  PixKeyType,
  TransactionType,
  Withdrawal as WithdrawalDto,
  WithdrawalPolicy,
  WithdrawalStatus,
} from '../domain/api-contracts';
import type { ListParams } from '../domain/list-params';
import { endOfDayIso, startOfDayIso } from '../domain/period';
import { MerchantApi, type Result } from './api';
import { readable } from './resource-value';

/* ── Saldo ────────────────────────────────────────────────────────────────── */

/* As formas que vêm da API não se redeclaram aqui: uma segunda cópia ficaria
   livre para divergir em silêncio do contrato. O `Readonly` é a única coisa que
   o console acrescenta — a tela lê, não muda. */
export type Account = Readonly<AccountDto>;

const EMPTY_ACCOUNT: Account = {
  id: '',
  storeId: '',
  environment: 'TEST',
  available: 0,
  pending: 0,
  blocked: 0,
  currency: 'BRL',
  updatedAt: '',
};

/** O saldo, e a próxima Liberação ao lado dele: nula sem nada a receber. */
export interface AccountBalance {
  readonly account: Account;
  readonly nextRelease: Readonly<NextRelease> | null;
}

/** O ledger do ambiente da sessão. Trocar de ambiente recarrega o console. */
export function accountResource() {
  const api = inject(MerchantApi);

  return readable(
    httpResource<AccountBalance>(() => api.request('/accounts/me'), {
      defaultValue: { account: EMPTY_ACCOUNT, nextRelease: null },
    }),
  );
}

/* ── Extrato ──────────────────────────────────────────────────────────────── */

/** Os tipos de lançamento que o console conhece, os mesmos da API. */
export type TransactionKind = TransactionType;

/**
 * Lê um mapa por tipo com o tipo que a API mandou, conhecido ou não: um tipo
 * novo não está no mapa e volta `undefined`, para quem chama decidir.
 */
function byKind<T>(
  map: Readonly<Partial<Record<TransactionKind, T>>>,
  type: string,
): T | undefined {
  return Object.hasOwn(map, type) ? map[type as TransactionKind] : undefined;
}

export interface LedgerEntry {
  readonly id: string;
  // `string & {}`, e não `string`: aceita o que a API mandar a mais sem apagar
  // os valores conhecidos do tipo (com `| string` a união inteira vira `string`).
  readonly type: TransactionKind | (string & {});
  readonly amount: number;
  readonly fee: number;
  readonly netAmount: number;
  readonly balanceAfter: number;
  readonly referenceType?: string;
  readonly referenceId?: string;
  readonly description?: string;
  readonly createdAt: string;
}

export interface LedgerPage {
  readonly data: readonly LedgerEntry[];
  readonly meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface LedgerQuery extends ListParams {
  readonly type: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly page: number;
  readonly limit: number;
}

export const LEDGER_QUERY: LedgerQuery = {
  type: '',
  startDate: '',
  endDate: '',
  page: 1,
  limit: 20,
};

export const EMPTY_LEDGER: LedgerPage = {
  data: [],
  meta: { page: 1, limit: LEDGER_QUERY.limit, total: 0, totalPages: 1 },
};

export function ledgerParams(query: LedgerQuery): Record<string, string | number> {
  return {
    page: query.page,
    limit: query.limit,
    ...(query.type ? { type: query.type } : {}),
    ...(query.startDate ? { startDate: startOfDayIso(query.startDate) } : {}),
    ...(query.endDate ? { endDate: endOfDayIso(query.endDate) } : {}),
  };
}

export function ledgerResource(query: Signal<LedgerQuery>) {
  const api = inject(MerchantApi);

  return readable(
    httpResource<LedgerPage>(() => api.request('/transactions', ledgerParams(query())), {
      defaultValue: EMPTY_LEDGER,
    }),
  );
}

/** O vocabulário do extrato: o tipo técnico vira frase de dinheiro. */
export const LEDGER_LABELS: Readonly<Record<TransactionKind, string>> = {
  PAYMENT_RECEIVED: 'Pagamento recebido',
  PAYMENT_RELEASED: 'Saldo liberado',
  REFUND_DEDUCTED: 'Estorno debitado',
  NEGATIVE_COMPENSATED: 'Saldo negativo compensado',
  WITHDRAWAL_RESERVED: 'Saque reservado',
  WITHDRAWAL_SENT: 'Saque enviado',
  WITHDRAWAL_REVERSED: 'Saldo devolvido',
  FEE_CHARGED: 'Taxa',
  ADJUSTMENT: 'Ajuste',
  DISPUTE_OPENED: 'Disputa aberta',
  DISPUTE_WON: 'Disputa ganha',
  DISPUTE_LOST: 'Disputa perdida',
};

/**
 * A frase de um lançamento. A Tarifa de Disputa é um `FEE_CHARGED` como
 * qualquer taxa, e é a referência à Disputa que diz qual taxa ela é.
 */
export function ledgerLabel(type: string, referenceType?: string): string {
  if (type === 'FEE_CHARGED' && referenceType?.toUpperCase() === 'DISPUTE') {
    return 'Tarifa de Disputa';
  }
  return byKind(LEDGER_LABELS, type) ?? type;
}

/**
 * Para onde o dinheiro de um lançamento foi.
 *
 * A API grava todo lançamento sem sinal (`netAmount` sempre positivo, estorno
 * e saque inclusive), então o sinal na tela não sai do número: sai do tipo.
 *
 * - `credit` entra no saldo da loja;
 * - `debit` sai dele;
 * - `move` só troca o dinheiro de balde, e o total não muda — por isso vem
 *   sem cor e com o caminho (`Disponível → Bloqueado`);
 * - `info` não move saldo nenhum (o `NEGATIVE_COMPENSATED` conta a história
 *   de uma liberação que já moveu).
 */
export type LedgerDirection = 'credit' | 'debit' | 'move' | 'info';

export interface LedgerFlow {
  readonly direction: LedgerDirection;
  /** De que balde para qual, num movimento interno. */
  readonly route?: string;
}

/** O `ADJUSTMENT` fica de fora de propósito: ele vai para os dois lados. */
const LEDGER_FLOWS: Readonly<Partial<Record<TransactionKind, LedgerFlow>>> = {
  PAYMENT_RECEIVED: { direction: 'credit' },
  PAYMENT_RELEASED: { direction: 'move', route: 'A receber → Disponível' },
  REFUND_DEDUCTED: { direction: 'debit' },
  NEGATIVE_COMPENSATED: { direction: 'info' },
  WITHDRAWAL_RESERVED: { direction: 'move', route: 'Disponível → Bloqueado' },
  WITHDRAWAL_SENT: { direction: 'debit' },
  WITHDRAWAL_REVERSED: { direction: 'move', route: 'Bloqueado → Disponível' },
  FEE_CHARGED: { direction: 'debit' },
  DISPUTE_OPENED: { direction: 'move', route: 'Disponível → Bloqueado' },
  DISPUTE_WON: { direction: 'move', route: 'Bloqueado → Disponível' },
  DISPUTE_LOST: { direction: 'debit' },
};

/** Tipo desconhecido (ou o `ADJUSTMENT`, que vai para os dois lados) segue o número. */
export function ledgerFlow(entry: { type: string; netAmount: number }): LedgerFlow {
  return (
    byKind(LEDGER_FLOWS, entry.type) ?? {
      direction: entry.netAmount < 0 ? 'debit' : entry.netAmount > 0 ? 'credit' : 'info',
    }
  );
}

/** O líquido com o sinal da direção: débito negativo, o resto como veio. */
export function signedNet(entry: { type: string; netAmount: number }): number {
  const magnitude = Math.abs(entry.netAmount);
  return ledgerFlow(entry).direction === 'debit' ? -magnitude : magnitude;
}

/* ── Destinos Pix ─────────────────────────────────────────────────────────── */

export type { PixKeyType };

export interface PixDestination {
  readonly id: string;
  readonly pixKey: string;
  readonly pixKeyType: PixKeyType;
  readonly holderName: string;
  readonly holderDocument: string;
  readonly isDefault: boolean;
  readonly isVerified: boolean;
  readonly hasWithdrawals: boolean;
  readonly createdAt: string;
}

export function destinationsResource() {
  const api = inject(MerchantApi);

  return readable(
    httpResource<readonly PixDestination[]>(() => api.request('/bank-accounts'), {
      defaultValue: [],
    }),
  );
}

/* ── Saques ───────────────────────────────────────────────────────────────── */

export type { WithdrawalStatus };

export type Withdrawal = Readonly<WithdrawalDto>;

export interface WithdrawalSummary {
  readonly pendingCount: number;
  readonly processingCount: number;
  readonly completedCount: number;
  readonly pendingOrProcessingAmount: number;
  readonly completedNetAmount: number;
}

export interface WithdrawalPage {
  readonly withdrawals: readonly Withdrawal[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly summary: WithdrawalSummary;
}

export interface WithdrawalTimelineEvent {
  readonly type: string;
  readonly label: string;
  readonly occurredAt: string;
  readonly amount?: number;
  readonly transactionId?: string;
  readonly description?: string;
}

export interface WithdrawalDetail {
  readonly withdrawal: Withdrawal;
  readonly bankAccount?: PixDestination | null;
  readonly transactions?: readonly LedgerEntry[];
  readonly timeline?: readonly WithdrawalTimelineEvent[];
}

export interface WithdrawalQuery extends ListParams {
  readonly q: string;
  readonly status: string;
  readonly account: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly page: number;
  readonly limit: number;
}

export const WITHDRAWAL_QUERY: WithdrawalQuery = {
  q: '',
  status: '',
  account: '',
  startDate: '',
  endDate: '',
  page: 1,
  limit: 20,
};

export const EMPTY_SUMMARY: WithdrawalSummary = {
  pendingCount: 0,
  processingCount: 0,
  completedCount: 0,
  pendingOrProcessingAmount: 0,
  completedNetAmount: 0,
};

export const EMPTY_WITHDRAWALS: WithdrawalPage = {
  withdrawals: [],
  total: 0,
  page: 1,
  limit: WITHDRAWAL_QUERY.limit,
  totalPages: 1,
  summary: EMPTY_SUMMARY,
};

export function withdrawalsParams(query: WithdrawalQuery): Record<string, string | number> {
  return {
    page: query.page,
    limit: query.limit,
    ...(query.status ? { status: query.status } : {}),
    // A tela chama de "conta"; a API, de `bankAccountId`.
    ...(query.account ? { bankAccountId: query.account } : {}),
    ...(query.q.trim() ? { q: query.q.trim() } : {}),
    ...(query.startDate ? { startDate: startOfDayIso(query.startDate) } : {}),
    ...(query.endDate ? { endDate: endOfDayIso(query.endDate) } : {}),
  };
}

export function withdrawalsResource(query: Signal<WithdrawalQuery>) {
  const api = inject(MerchantApi);

  return readable(
    httpResource<WithdrawalPage>(() => api.request('/withdrawals', withdrawalsParams(query())), {
      defaultValue: EMPTY_WITHDRAWALS,
    }),
  );
}

export function withdrawalResource(id: Signal<string>) {
  const api = inject(MerchantApi);

  return readable(
    httpResource<WithdrawalDetail | undefined>(() =>
      id() ? api.request(`/withdrawals/${id()}`) : undefined,
    ),
  );
}

/**
 * A regra de saque e o dia da conta da sessão: o que o formulário usa para
 * avisar antes. Sem `defaultValue` de propósito — uma regra inventada enquanto
 * a de verdade não chega seria exatamente a cópia que este recurso aposentou.
 */
export function withdrawalPolicyResource() {
  const api = inject(MerchantApi);

  return readable(
    httpResource<WithdrawalPolicy | undefined>(() => api.request('/withdrawals/policy')),
  );
}

/* ── Comandos ─────────────────────────────────────────────────────────────── */

/**
 * Os movimentos de dinheiro do lojista.
 *
 * A criação de saque leva `Idempotency-Key` presa à **intenção** — valor e
 * destino —, e não ao clique: resposta perdida reenviada não vira um segundo
 * saque, e corrigir o valor digitado gera intenção nova em vez de `409`.
 */
export class MoneyCommands {
  constructor(private readonly api: MerchantApi) {}

  createWithdrawal(input: {
    bankAccountId: string;
    amount: number;
  }): Promise<Result<WithdrawalDetail>> {
    return this.api.post<WithdrawalDetail>('/withdrawals', input, {
      intent: `withdrawal:${input.bankAccountId}:${input.amount}`,
    });
  }

  forgetWithdrawal(input: { bankAccountId: string; amount: number }): void {
    this.api.forget(`withdrawal:${input.bankAccountId}:${input.amount}`);
  }

  createDestination(input: {
    pixKey: string;
    pixKeyType: PixKeyType;
    holderName: string;
    holderDocument: string;
    isDefault?: boolean;
  }): Promise<Result<PixDestination>> {
    return this.api.post<PixDestination>('/bank-accounts', input);
  }

  setDefaultDestination(id: string): Promise<Result<void>> {
    return this.api.patch<void>(`/bank-accounts/${id}/default`, {});
  }

  removeDestination(id: string): Promise<Result<void>> {
    return this.api.delete<void>(`/bank-accounts/${id}`);
  }

  /** Simulação TEST: leva o saque ao desfecho sem esperar o worker. */
  completeWithdrawal(id: string): Promise<Result<WithdrawalDetail>> {
    return this.api.post<WithdrawalDetail>(`/dev/withdrawals/${id}/complete`, {});
  }

  failWithdrawal(
    id: string,
    reason = 'Falha simulada pelo console',
  ): Promise<Result<WithdrawalDetail>> {
    return this.api.post<WithdrawalDetail>(`/dev/withdrawals/${id}/fail`, { reason });
  }
}

export function moneyCommands(): MoneyCommands {
  return new MoneyCommands(inject(MerchantApi));
}
