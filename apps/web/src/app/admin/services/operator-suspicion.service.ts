import { computed, inject, Injectable, signal } from '@angular/core';
import { finalize, map, Observable, tap } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import { ApiClientService, apiErrorMessage, toHttpParams } from '../domain/api-contracts';

export type SuspicionReference = 'STORE_AVERAGE' | 'FLOOR';

/** O que o motor viu quando levantou a Suspeita, congelado. Centavos. */
export interface VolumeEvidence {
  measure: number;
  storeAverage: number;
  floor: number;
  threshold: number;
  reference: SuspicionReference;
  windowStart: string;
  windowEnd: string;
  /** A tela só conta; ver os pagamentos é investigar a loja. */
  paymentIds: string[];
}

/** Uma Suspeita, como `GET /operator/suspicions` a devolve. */
export interface OperatorSuspicion {
  id: string;
  storeId: string;
  type: 'VOLUME' | (string & {});
  status: 'OPEN' | 'CONFIRMED' | 'DISMISSED';
  evidence: VolumeEvidence;
  reason: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  /** Quando o motor a levantou. */
  createdAt: string;
  store: { id: string; name: string; slug: string };
}

/** Os dois vereditos, como a API os aceita. Decidir é definitivo. */
export type SuspicionVerdict = 'confirmed' | 'dismissed';

interface ListSuspicionsResponse {
  data: OperatorSuspicion[];
  /** Abertas, todas as páginas somadas. */
  total: number;
  limit: number;
  offset: number;
}

/**
 * As Suspeitas abertas que o motor de risco levantou.
 *
 * Vêm da mais antiga para a mais nova, e não pedem ambiente: Suspeita só existe
 * em LIVE. Ler a lista não grava nada na trilha; investigar é abrir a loja.
 * Confirmar ou descartar grava a linha na trilha e tira a Suspeita da lista.
 */
@Injectable({
  providedIn: 'root',
})
export class OperatorSuspicionService {
  private readonly api = inject(ApiClientService);

  private readonly suspicionsState = signal<OperatorSuspicion[]>([]);
  private readonly isLoadingState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly limitState = signal(50);
  private readonly offsetState = signal(0);
  private readonly totalState = signal(0);

  readonly suspicions = computed(() => this.suspicionsState());
  readonly isLoading = computed(() => this.isLoadingState());
  readonly error = computed(() => this.errorState());
  readonly limit = computed(() => this.limitState());
  readonly offset = computed(() => this.offsetState());
  readonly total = computed(() => this.totalState());

  readonly hasMore = computed(
    () => this.offsetState() + this.suspicionsState().length < this.totalState(),
  );

  loadOpen(query: { limit?: number; offset?: number } = {}): void {
    this.isLoadingState.set(true);
    this.errorState.set(null);

    const params = toHttpParams({ limit: query.limit, offset: query.offset });

    this.api
      .get<ListSuspicionsResponse>('/operator/suspicions', { params })
      .pipe(finalize(() => this.isLoadingState.set(false)))
      .subscribe({
        next: (response) => {
          this.suspicionsState.set(response.data);
          this.totalState.set(response.total);
          this.limitState.set(response.limit);
          this.offsetState.set(response.offset);
        },
        error: (err: HttpErrorResponse) => {
          this.errorState.set(
            apiErrorMessage(err) || err.message || 'Erro ao carregar as Suspeitas',
          );
        },
      });
  }

  /**
   * Confirma ou descarta uma Suspeita aberta. Só veredito: não suspende a loja
   * nem mexe em dinheiro. O motivo é exigido de novo no use case; uma segunda
   * decisão volta 409.
   */
  decide(
    suspicionId: string,
    verdict: SuspicionVerdict,
    reason: string,
  ): Observable<Omit<OperatorSuspicion, 'store'>> {
    return this.api
      .post<{ suspicion: Omit<OperatorSuspicion, 'store'> }>(
        `/operator/suspicions/${suspicionId}/decision`,
        { verdict, reason },
      )
      .pipe(
        map((response) => response.suspicion),
        tap(() => {
          // A resolvida sai da lista de abertas sem recarregar a página.
          this.suspicionsState.update((items) => items.filter((item) => item.id !== suspicionId));
          this.totalState.update((total) => Math.max(total - 1, 0));
        }),
      );
  }
}
