import { DatePipe } from '@angular/common';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCcw, lucideShieldAlert } from '@ng-icons/lucide';
import { Subscription } from 'rxjs';

import {
  OperatorSuspicionService,
  type SuspicionReference,
} from '../../services/operator-suspicion.service';
import { formatCents } from '../../domain/money';
import {
  AdmButton,
  AdmChip,
  AdmCopy,
  AdmPageHeader,
  AdmPageState,
  AdmPagination,
  AdmPanel,
  AdmSkeletonRows,
  AdmTable,
} from '../../ui';

const LIMIT = 50;

const REFERENCE_LABEL: Record<SuspicionReference, string> = {
  STORE_AVERAGE: 'Média da loja',
  FLOOR: 'Piso',
};

/**
 * As Suspeitas abertas que o motor de risco levantou.
 *
 * Separada da Fila de propósito: decidir sobre LIVE e julgar um pico de
 * movimento são decisões de natureza diferente. A tela mostra a evidência como
 * o motor a congelou — medida, média da loja, piso, limiar e qual referência
 * venceu — e só conta os pagamentos: vê-los é investigar a loja, que é outra
 * porta e grava a própria linha na trilha. Ler esta lista não grava nada.
 */
@Component({
  selector: 'app-operator-suspicions',
  standalone: true,
  imports: [
    DatePipe,
    NgIcon,
    AdmButton,
    AdmChip,
    AdmCopy,
    AdmPageHeader,
    AdmPageState,
    AdmPagination,
    AdmPanel,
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
  private routeSub?: Subscription;

  protected readonly money = formatCents;
  protected readonly referenceLabel = REFERENCE_LABEL;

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

  private load(): void {
    this.suspicions.loadOpen({ limit: LIMIT, offset: this.offset() });
  }
}
