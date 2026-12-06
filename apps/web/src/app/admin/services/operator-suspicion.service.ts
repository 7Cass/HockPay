import { computed, inject, Injectable, signal } from '@angular/core';
import { finalize } from 'rxjs';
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
}
