import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCcw, lucideShieldAlert } from '@ng-icons/lucide';

import { OperatorInvestigationService } from '../../../services/operator-investigation.service';
import { formatCents } from '../../../domain/money';
import {
  SUSPICION_REFERENCE_LABEL,
  SUSPICION_STATUS_LABEL,
  SUSPICION_STATUS_TONE,
} from '../../../domain/suspicion';
import { AdmButton, AdmChip, AdmPageState, AdmPagination, AdmPanel, AdmTable } from '../../../ui';

const LIMIT = 10;

/**
 * As Suspeitas da loja, no detalhe dela: o histórico de risco que o operador lê
 * antes de decidir qualquer outra coisa sobre a loja.
 *
 * Abertas e resolvidas, da mais recente para a mais antiga. A evidência é a que
 * o motor congelou; dos pagamentos, só a contagem — vê-los é a investigação
 * logo abaixo. Uma resolvida mostra o veredito, o motivo, quem decidiu e
 * quando. Ler esta seção não grava nada: a linha `store.investigated` é a do
 * GET da loja, que abriu esta tela.
 */
@Component({
  selector: 'app-operator-store-suspicions',
  standalone: true,
  imports: [DatePipe, NgIcon, AdmButton, AdmChip, AdmPageState, AdmPagination, AdmPanel, AdmTable],
  providers: [provideIcons({ lucideRefreshCcw, lucideShieldAlert })],
  templateUrl: './store-suspicions.html',
  styleUrl: './store-suspicions.css',
})
export class OperatorStoreSuspicions {
  readonly storeId = input.required<string>();

  protected readonly reads = inject(OperatorInvestigationService);

  protected readonly money = formatCents;
  protected readonly referenceLabel = SUSPICION_REFERENCE_LABEL;
  protected readonly statusLabel = SUSPICION_STATUS_LABEL;
  protected readonly statusTone = SUSPICION_STATUS_TONE;

  protected readonly offset = signal(0);

  constructor() {
    // Outra loja começa da primeira página.
    effect(() => {
      const storeId = this.storeId();
      untracked(() => this.goToOffset(0, storeId));
    });
  }

  protected readonly page = computed(() => this.reads.suspicions.data());

  protected readonly hasMore = computed(() => {
    const page = this.page();
    return !!page && page.offset + page.data.length < page.total;
  });

  /** A faixa de itens nesta página, de quantos, e a página; veja `queue.ts`. */
  protected readonly range = computed(() => {
    const page = this.page();
    if (!page || page.data.length === 0) return '';
    const current = Math.floor(page.offset / LIMIT) + 1;
    const pages = Math.max(Math.ceil(page.total / LIMIT), 1);
    const total = page.total.toLocaleString('pt-BR');
    return `${page.offset + 1}–${page.offset + page.data.length} de ${total} · página ${current} de ${pages}`;
  });

  protected reload(): void {
    this.goToOffset(this.offset());
  }

  protected goToOffset(offset: number, storeId = this.storeId()): void {
    const next = Math.max(offset, 0);
    this.offset.set(next);
    if (storeId) this.reads.loadSuspicions(storeId, { limit: LIMIT, offset: next });
  }

  protected readonly limit = LIMIT;
}
