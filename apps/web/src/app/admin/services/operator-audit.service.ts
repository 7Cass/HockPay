import { computed, inject, Injectable, signal } from '@angular/core';
import { finalize } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import { ApiClientService, apiErrorMessage, toHttpParams } from '../domain/api-contracts';

export type OperatorAuditAction =
  | 'operator.login'
  | 'operator.logout'
  | 'store.live_approved'
  | 'store.live_rejected'
  | 'store.live_suspended'
  | 'store.commercial_terms_changed'
  | 'store.investigated'
  | 'store.suspicion_confirmed'
  | 'store.suspicion_dismissed';

/** Uma linha da trilha, como a API a devolve. */
export interface OperatorAuditLog {
  id: string;
  operatorId: string;
  // `string & {}`, e não `string`: aceita o que a API mandar a mais sem apagar
  // os valores conhecidos do tipo (com `| string` a união inteira vira `string`).
  action: OperatorAuditAction | (string & {});
  targetType: string;
  targetId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface ListAuditLogsQuery {
  limit?: number;
  offset?: number;
  operatorId?: string;
}

interface ListAuditLogsResponse {
  data: OperatorAuditLog[];
  /** Linhas no filtro, todas as páginas somadas. */
  total: number;
  limit: number;
  offset: number;
}

/**
 * A trilha da mesa.
 *
 * É append-only e vem da mais nova para a mais antiga. Como a fila, ela pagina
 * por offset e devolve o total do filtro, para a tela dizer quantas linhas há
 * e em que página se está.
 */
@Injectable({
  providedIn: 'root',
})
export class OperatorAuditService {
  private readonly api = inject(ApiClientService);

  private readonly logsState = signal<OperatorAuditLog[]>([]);
  private readonly isLoadingState = signal(false);
  private readonly errorState = signal<string | null>(null);
  private readonly limitState = signal(50);
  private readonly offsetState = signal(0);
  private readonly totalState = signal(0);

  readonly logs = computed(() => this.logsState());
  readonly isLoading = computed(() => this.isLoadingState());
  readonly error = computed(() => this.errorState());
  readonly limit = computed(() => this.limitState());
  readonly offset = computed(() => this.offsetState());
  readonly total = computed(() => this.totalState());

  /** Há mais páginas quando esta não chega ao fim do total. */
  readonly hasMore = computed(
    () => this.offsetState() + this.logsState().length < this.totalState(),
  );

  loadLogs(query: ListAuditLogsQuery = {}): void {
    this.isLoadingState.set(true);
    this.errorState.set(null);

    const params = toHttpParams({
      limit: query.limit,
      offset: query.offset,
      operatorId: query.operatorId,
    });

    this.api
      .get<ListAuditLogsResponse>('/operator/audit-logs', { params })
      .pipe(finalize(() => this.isLoadingState.set(false)))
      .subscribe({
        next: (response) => {
          this.logsState.set(response.data);
          this.totalState.set(response.total);
          this.limitState.set(response.limit);
          this.offsetState.set(response.offset);
        },
        error: (err: HttpErrorResponse) => {
          this.errorState.set(apiErrorMessage(err) || err.message || 'Erro ao carregar a trilha');
        },
      });
  }
}
