import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { heldDisputesResource } from '../../data/disputes';
import { listQuery } from '../../data/list-query';
import {
  LEDGER_LABELS,
  LEDGER_QUERY,
  type LedgerEntry,
  accountResource,
  ledgerFlow,
  ledgerLabel,
  ledgerResource,
  signedNet,
} from '../../data/money';
import { MerchantSession } from '../../data/session';
import { toApiFailure } from '../../domain/api-error';
import { nextReleaseNote } from '../../domain/next-release';
import {
  MerButton,
  MerField,
  MerPageHeader,
  MerPageState,
  MerPagination,
  MerPanel,
  MerStat,
  MerTable,
} from '../../ui';

const TYPES = [
  { value: '', label: 'Todos os tipos' },
  ...Object.entries(LEDGER_LABELS).map(([value, label]) => ({ value, label })),
];

/**
 * Saldo e Extrato: o ledger do ambiente da sessão, linha a linha.
 *
 * A tela diz **qual** ledger está mostrando. LIVE aqui é saldo simulado, e um
 * saldo LIVE apresentado como saldo de verdade seria a mentira mais cara que
 * este simulador consegue contar.
 */
@Component({
  selector: 'app-console-financials',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    MerButton,
    MerField,
    MerPageHeader,
    MerPageState,
    MerPagination,
    MerPanel,
    MerStat,
    MerTable,
  ],
  templateUrl: './financials.html',
  styleUrl: './financials.css',
})
export class ConsoleFinancials {
  private readonly session = inject(MerchantSession);

  protected readonly query = listQuery(LEDGER_QUERY);
  protected readonly params = this.query.params;
  protected readonly types = TYPES;

  protected readonly account = accountResource();
  protected readonly ledger = ledgerResource(this.params);
  protected readonly disputes = heldDisputesResource();

  protected readonly balance = computed(() => this.account.value().account);
  protected readonly currency = computed(() => this.balance().currency || 'BRL');
  protected readonly page = computed(() => this.ledger.value());

  /* ── Saldo negativo e o bloqueado em Disputa (docs/adr/0015) ──────────── */
  protected readonly negative = computed(() => this.balance().available < 0);

  protected readonly availableNote = computed(() =>
    this.negative()
      ? 'Negativo por Disputa: as próximas liberações cobrem primeiro esse valor, e o saque espera.'
      : 'Pronto para sacar',
  );

  protected readonly pendingNote = computed(
    () =>
      nextReleaseNote(this.account.value().nextRelease, (cents) => this.money(cents)) ??
      'Confirmado, esperando liberação',
  );

  /** O bloqueado tem dois donos: a Disputa em aberto e o saque em voo. */
  protected readonly blockedNote = computed(() => {
    const blocked = this.balance().blocked;
    // Lida à parte, a soma das Disputas pode chegar antes do saldo: nunca passa dele.
    const held = Math.min(this.disputes.value().summary.heldAmount, blocked);
    if (held <= 0) return 'Reservado por saque em voo';

    const parts = [`${this.money(held)} em Disputa`];
    if (blocked > held) parts.push(`${this.money(blocked - held)} por saque em voo`);
    return parts.join(' · ');
  });

  protected readonly failure = computed(() => {
    const error = this.ledger.error() ?? this.account.error();
    return error ? toApiFailure(error) : null;
  });

  protected readonly isEmpty = computed(
    () => !this.ledger.isLoading() && this.page().data.length === 0,
  );

  protected readonly ledgerNote = computed(() =>
    this.session.isLive()
      ? 'O saldo LIVE da loja — simulado. Não existe adquirente: nenhum dinheiro real se move, e o ledger TEST é separado.'
      : 'O saldo TEST da loja. LIVE tem um ledger separado, e você troca de ambiente na barra do topo.',
  );

  protected readonly emptyMessage = computed(() =>
    this.query.touched()
      ? 'Nenhum lançamento no tipo ou no período escolhido.'
      : 'Pagamentos, liberações, taxas e saques aparecem aqui, um a um.',
  );

  protected label(entry: LedgerEntry): string {
    return ledgerLabel(entry.type, entry.referenceType);
  }

  protected setType(value: string): void {
    this.query.set({ type: value });
  }

  protected setStart(value: string): void {
    this.query.set({ startDate: value });
  }

  protected setEnd(value: string): void {
    this.query.set({ endDate: value });
  }

  protected clear(): void {
    this.query.clear();
  }

  protected goTo(page: number): void {
    this.query.page(page);
  }

  protected reload(): void {
    this.account.reload();
    this.ledger.reload();
    this.disputes.reload();
  }

  protected money(cents: number): string {
    return (cents / 100).toLocaleString('pt-BR', {
      style: 'currency',
      currency: this.currency(),
    });
  }

  protected short(value?: string | null): string {
    if (!value) return '—';
    return value.length <= 12 ? value : `${value.slice(0, 8)}…`;
  }

  /**
   * No extrato o sinal é a informação — é o único lugar onde valor ganha cor.
   * Ele vem da direção do lançamento, e não do número, que a API grava sem
   * sinal: entrada é verde, saída é vermelha com menos, e o movimento entre
   * baldes fica sem cor, porque o total não mudou.
   */
  protected sign(entry: LedgerEntry): 'pos' | 'neg' | null {
    switch (ledgerFlow(entry).direction) {
      case 'credit':
        return 'pos';
      case 'debit':
        return 'neg';
      default:
        return null;
    }
  }

  protected net(entry: LedgerEntry): number {
    return signedNet(entry);
  }

  /** O caminho de um movimento interno; nos outros, a descrição da API. */
  protected detail(entry: LedgerEntry): string {
    return ledgerFlow(entry).route ?? (entry.description || this.short(entry.id));
  }

  protected isDispute(entry: LedgerEntry): boolean {
    return entry.referenceType?.toUpperCase() === 'DISPUTE' && !!entry.referenceId;
  }

  protected isPayment(entry: LedgerEntry): boolean {
    const type = entry.referenceType?.toUpperCase();
    return type === 'PAYMENT' && !!entry.referenceId;
  }
}
