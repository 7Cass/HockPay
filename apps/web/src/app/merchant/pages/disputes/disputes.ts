import { DatePipe } from '@angular/common';
import { Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';

import { DISPUTE_QUERY, type DisputeView, disputesResource } from '../../data/disputes';
import { listQuery } from '../../data/list-query';
import { toApiFailure } from '../../domain/api-error';
import { paymentMethodCell } from '../../domain/charge-outcomes';
import {
  DISPUTE_STATUS_OPTIONS,
  deadlineLabel,
  deadlineTone,
  disputeReasonLabel,
  disputeStatusLabel,
  disputeStatusTone,
} from '../../domain/disputes';
import {
  MerButton,
  MerChip,
  MerField,
  MerPageHeader,
  MerPageState,
  MerPagination,
  MerPanel,
  MerTable,
} from '../../ui';

/**
 * Disputas: as contestações de cartão da loja, no ambiente da sessão.
 *
 * A pergunta que a tela responde primeiro é "o que ainda posso responder, e
 * até quando": por isso o prazo restante ganha coluna própria, e o filtro de
 * status vive na URL como nas outras listas.
 */
@Component({
  selector: 'app-console-disputes',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    MerButton,
    MerChip,
    MerField,
    MerPageHeader,
    MerPageState,
    MerPagination,
    MerPanel,
    MerTable,
  ],
  templateUrl: './disputes.html',
  styleUrl: './disputes.css',
})
export class ConsoleDisputes {
  protected readonly query = listQuery(DISPUTE_QUERY);
  protected readonly params = this.query.params;
  protected readonly disputes = disputesResource(this.params);
  protected readonly statusOptions = DISPUTE_STATUS_OPTIONS;

  protected readonly page = computed(() => this.disputes.value());
  protected readonly failure = computed(() =>
    this.disputes.error() ? toApiFailure(this.disputes.error()) : null,
  );
  protected readonly isEmpty = computed(
    () => !this.disputes.isLoading() && this.page().disputes.length === 0,
  );

  protected readonly emptyMessage = computed(() =>
    this.query.touched()
      ? 'Nenhuma Disputa neste status. Solte o filtro para ver as outras.'
      : 'Quando um emissor contestar uma compra de cartão, ela aparece aqui com o prazo para responder.',
  );

  protected setStatus(value: string): void {
    this.query.set({ status: value });
  }

  protected clear(): void {
    this.query.clear();
  }

  protected goTo(page: number): void {
    this.query.page(page);
  }

  protected reload(): void {
    this.disputes.reload();
  }

  protected statusLabel(status: string): string {
    return disputeStatusLabel(status);
  }

  protected statusTone(status: string) {
    return disputeStatusTone(status);
  }

  protected reasonLabel(reason: string): string {
    return disputeReasonLabel(reason);
  }

  protected deadline(dispute: DisputeView): string {
    return deadlineLabel(dispute);
  }

  protected deadlineTone(dispute: DisputeView) {
    return deadlineTone(dispute);
  }

  protected methodCell(dispute: DisputeView) {
    return paymentMethodCell(dispute.payment);
  }

  protected money(cents: number): string {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}
