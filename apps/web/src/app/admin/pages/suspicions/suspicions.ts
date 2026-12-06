import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCcw, lucideShieldAlert } from '@ng-icons/lucide';
import { Subscription } from 'rxjs';

import { apiErrorMessage } from '../../domain/api-contracts';
import { OperatorSuspicionService } from '../../services/operator-suspicion.service';
import { formatCents } from '../../domain/money';
import {
  type OperatorSuspicion,
  SUSPICION_REFERENCE_LABEL,
  SUSPICION_STATUS_LABEL,
  type SuspicionVerdict,
  VERDICT_STATUS,
} from '../../domain/suspicion';
import {
  AdmButton,
  AdmChip,
  AdmCopy,
  AdmField,
  AdmPageHeader,
  AdmPageState,
  AdmPagination,
  AdmPanel,
  AdmSheet,
  AdmSkeletonRows,
  AdmTable,
  AdmToastService,
} from '../../ui';

const LIMIT = 50;

interface VerdictSpec {
  verdict: SuspicionVerdict;
  label: string;
  consequence: string;
}

/**
 * Os dois vereditos. A consequência diz o que confirmar NÃO faz: suspender a
 * loja ou mover dinheiro é outro ato, com o próprio motivo e a própria linha.
 */
const VERDICTS: readonly VerdictSpec[] = [
  {
    verdict: 'confirmed',
    label: 'Confirmar',
    consequence:
      'Registra que a Suspeita procede. Só o veredito: a loja não é suspensa e nenhum dinheiro se move — para isso, use os poderes da loja depois. Não dá para desfazer.',
  },
  {
    verdict: 'dismissed',
    label: 'Descartar',
    consequence:
      'Registra que a Suspeita não procede. Não dá para reabrir: se mudar de ideia, aja sobre a loja com um motivo que cite esta Suspeita.',
  },
];

/**
 * As Suspeitas abertas que o motor de risco levantou.
 *
 * Separada da Fila de propósito: decidir sobre LIVE e julgar um pico de
 * movimento são decisões de natureza diferente. A tela mostra a evidência como
 * o motor a congelou — medida, média da loja, piso, limiar e qual referência
 * venceu — e só conta os pagamentos: vê-los é investigar a loja, que é outra
 * porta e grava a própria linha na trilha. Ler esta lista não grava nada.
 *
 * Cada Suspeita se confirma ou se descarta pelo mesmo painel da Fila, com
 * motivo obrigatório (exigido de novo no use case). A resolvida sai da lista.
 */
@Component({
  selector: 'app-operator-suspicions',
  standalone: true,
  imports: [
    DatePipe,
    NgIcon,
    RouterLink,
    AdmButton,
    AdmChip,
    AdmCopy,
    AdmField,
    AdmPageHeader,
    AdmPageState,
    AdmPagination,
    AdmPanel,
    AdmSheet,
    AdmSkeletonRows,
    AdmTable,
  ],
  providers: [provideIcons({ lucideRefreshCcw, lucideShieldAlert })],
  templateUrl: './suspicions.html',
  styleUrl: './suspicions.css',
})
export class OperatorSuspicionsPage implements OnInit, OnDestroy {
  protected readonly suspicions = inject(OperatorSuspicionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AdmToastService);
  private routeSub?: Subscription;

  protected readonly money = formatCents;
  protected readonly referenceLabel = SUSPICION_REFERENCE_LABEL;
  protected readonly verdicts = VERDICTS;

  /** A Suspeita e o veredito que o painel está pedindo motivo para. */
  protected readonly pending = signal<{ suspicion: OperatorSuspicion; spec: VerdictSpec } | null>(
    null,
  );
  protected readonly reason = signal('');
  protected readonly isDeciding = signal(false);

  protected readonly offset = signal(0);
  protected readonly page = computed(() => Math.floor(this.offset() / LIMIT) + 1);
  protected readonly pageCount = computed(() =>
    Math.max(Math.ceil(this.suspicions.total() / LIMIT), 1),
  );

  /** A faixa de itens nesta página, de quantos, e a página; veja `queue.ts`. */
  protected readonly range = computed(() => {
    const count = this.suspicions.suspicions().length;
    if (count === 0) return '';
    const total = this.suspicions.total().toLocaleString('pt-BR');
    return `${this.offset() + 1}–${this.offset() + count} de ${total} · página ${this.page()} de ${this.pageCount()}`;
  });

  ngOnInit(): void {
    this.routeSub = this.route.queryParamMap.subscribe((params) => {
      this.offset.set(Math.max(Number(params.get('offset') ?? 0) || 0, 0));
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
  }

  protected reload(): void {
    this.load();
  }

  protected goToOffset(offset: number): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { offset: offset > 0 ? offset : null },
      queryParamsHandling: 'merge',
    });
  }

  protected ask(suspicion: OperatorSuspicion, spec: VerdictSpec): void {
    this.reason.set('');
    this.pending.set({ suspicion, spec });
  }

  protected closeSheet(): void {
    if (this.isDeciding()) return;
    this.pending.set(null);
  }

  protected setReason(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }

  protected confirm(): void {
    const pending = this.pending();
    const reason = this.reason().trim();

    if (!pending || this.isDeciding()) return;

    if (!reason) {
      this.toast.bad('O motivo é obrigatório — ele é a trilha.');
      return;
    }

    this.isDeciding.set(true);

    this.suspicions.decide(pending.suspicion.id, pending.spec.verdict, reason).subscribe({
      next: () => {
        this.isDeciding.set(false);
        this.pending.set(null);
        this.toast.ok(
          `${pending.suspicion.store.name}: Suspeita ${SUSPICION_STATUS_LABEL[VERDICT_STATUS[pending.spec.verdict]].toLowerCase()}.`,
          'A linha já está na trilha, com o motivo.',
        );
      },
      error: (err: HttpErrorResponse) => {
        this.isDeciding.set(false);
        this.toast.bad(apiErrorMessage(err) || 'Não foi possível registrar o veredito.');
        if (err.status === 409) {
          // Outro operador decidiu antes: a linha da tela está velha.
          this.pending.set(null);
          this.load();
        }
      },
    });
  }

  private load(): void {
    this.suspicions.loadOpen({ limit: LIMIT, offset: this.offset() });
  }
}
