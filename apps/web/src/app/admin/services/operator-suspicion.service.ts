import { computed, inject, Injectable, signal } from '@angular/core';
import { finalize, map, Observable, tap } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import { ApiClientService, apiErrorMessage, toHttpParams } from '../domain/api-contracts';
import type { OperatorSuspicion, StoreSuspicion, SuspicionVerdict } from '../domain/suspicion';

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
  ): Observable<StoreSuspicion> {
    return this.api
      .post<{ suspicion: StoreSuspicion }>(`/operator/suspicions/${suspicionId}/decision`, {
        verdict,
        reason,
      })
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
