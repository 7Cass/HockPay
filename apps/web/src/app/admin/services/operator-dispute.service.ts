import { computed, inject, Injectable, signal } from '@angular/core';
import { finalize, map, Observable } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import {
  ApiClientService,
  apiErrorMessage,
  toHttpParams,
  type ApiEnvironment,
} from '../domain/api-contracts';
import type { DeskDispute, DisputeOutcome, DisputeStatus } from '../domain/dispute';
import type { OffsetPage } from '../domain/pagination';

export interface DisputeQuery {
  statuses?: readonly DisputeStatus[];
  environment?: ApiEnvironment;
  storeId?: string;
  limit?: number;
  offset?: number;
}

/**
 * As Disputas de todas as lojas, para a mesa decidir.
 *
 * A fila mistura TEST e LIVE quando nada a estreita, e cada item traz o próprio
 * ambiente. Ler a lista e o detalhe não grava nada na trilha; decidir grava a
 * linha, com o motivo, na mesma transação do dinheiro.
 */
@Injectable({
  providedIn: 'root',
})
export class OperatorDisputeService {
  private readonly api = inject(ApiClientService);

  private readonly disputesState = signal<DeskDispute[]>([]);
  private readonly isLoadingState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly limitState = signal(50);
  private readonly offsetState = signal(0);
  private readonly totalState = signal(0);

  readonly disputes = computed(() => this.disputesState());
  readonly isLoading = computed(() => this.isLoadingState());
  readonly error = computed(() => this.errorState());
  readonly limit = computed(() => this.limitState());
  readonly offset = computed(() => this.offsetState());
  readonly total = computed(() => this.totalState());

  readonly hasMore = computed(
    () => this.offsetState() + this.disputesState().length < this.totalState(),
  );

  load(query: DisputeQuery = {}): void {
    this.isLoadingState.set(true);
    this.errorState.set(null);

    this.page(query)
      .pipe(finalize(() => this.isLoadingState.set(false)))
      .subscribe({
        next: (response) => {
          this.disputesState.set(response.data);
          this.totalState.set(response.total);
          this.limitState.set(response.limit);
          this.offsetState.set(response.offset);
        },
        error: (err: HttpErrorResponse) => {
          this.errorState.set(
            apiErrorMessage(err) || err.message || 'Erro ao carregar as Disputas',
          );
        },
      });
  }

  /**
   * Uma página sem estado. É também a contagem da loja: o `total` de
   * OPEN + UNDER_REVIEW de uma loja num ambiente, pedido com `limit` 1.
   */
  page(query: DisputeQuery): Observable<OffsetPage<DeskDispute>> {
    const params = toHttpParams({
      status: query.statuses?.length ? query.statuses.join(',') : undefined,
      environment: query.environment,
      storeId: query.storeId,
      limit: query.limit,
      offset: query.offset,
    });
    return this.api.get<OffsetPage<DeskDispute>>('/operator/disputes', { params });
  }

  get(disputeId: string): Observable<DeskDispute> {
    return this.api
      .get<{ dispute: DeskDispute }>(`/operator/disputes/${disputeId}`)
      .pipe(map((response) => response.dispute));
  }

  /**
   * Decide uma Disputa em análise. O ambiente vai como confirmação, como no
   * estorno pela mesa; o motivo é exigido de novo no use case. Uma Disputa que
   * não está em análise volta 409.
   */
  decide(
    dispute: Pick<DeskDispute, 'id' | 'environment'>,
    outcome: DisputeOutcome,
    reason: string,
  ): Observable<Omit<DeskDispute, 'store'>> {
    return this.api
      .post<{ dispute: Omit<DeskDispute, 'store'> }>(`/operator/disputes/${dispute.id}/decision`, {
        outcome,
        environment: dispute.environment,
        reason,
      })
      .pipe(map((response) => response.dispute));
  }
}
