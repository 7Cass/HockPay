import { inject, Injectable, signal, type Signal } from '@angular/core';
import { finalize, Observable, type Subscription } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import { ApiClientService, apiErrorMessage, toHttpParams } from '../domain/api-contracts';
import type {
  Account,
  ApiEnvironment,
  GetPaymentTimelineResponseDto,
  PaymentObject,
  PaymentStatus,
  TransactionObject,
  WebhookConfig,
  WebhookLog,
  WithdrawalPolicy,
} from '../domain/api-contracts';
import type { StoreSuspicion } from '../domain/suspicion';
import { OPEN_DISPUTE_STATUSES, type DeskDispute } from '../domain/dispute';
import type { OffsetPage } from '../domain/pagination';

export type StoreSuspicionsPage = OffsetPage<StoreSuspicion>;

/** Os ambientes que a mesa investiga, um de cada vez. Obrigatório, e sem default. */
export const OPERATOR_ENVIRONMENTS: readonly ApiEnvironment[] = ['TEST', 'LIVE'];

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * Uma seção da investigação: o que ela carregou, se está carregando, e o que
 * deu errado.
 *
 * Existe para que as cinco leituras não repitam o mesmo trio de signals cinco
 * vezes — e para que a tela leia todas do mesmo jeito.
 */
class Section<T> {
  private readonly dataState = signal<T | null>(null);
  private readonly loadingState = signal(false);
  private readonly errorState = signal<string | null>(null);

  readonly data: Signal<T | null> = this.dataState.asReadonly();
  readonly isLoading: Signal<boolean> = this.loadingState.asReadonly();
  readonly error: Signal<string | null> = this.errorState.asReadonly();

  private inFlight: Subscription | null = null;
  private scope: string | null = null;

  /**
   * Carrega a seção. Só a última leitura vale: a anterior é cancelada, senão
   * uma resposta TEST lenta chegava depois da LIVE e ficava na tela rotulada
   * LIVE. `scope` diz de quem é o dado (loja e ambiente); se ele mudou, o dado
   * velho sai da tela na hora, em vez de esperar a resposta nova.
   */
  load(request: Observable<T>, scope: string): void {
    this.inFlight?.unsubscribe();
    if (scope !== this.scope) this.dataState.set(null);
    this.scope = scope;
    this.loadingState.set(true);
    this.errorState.set(null);

    this.inFlight = request.pipe(finalize(() => this.loadingState.set(false))).subscribe({
      next: (value) => this.dataState.set(value),
      error: (err: HttpErrorResponse) => {
        this.dataState.set(null);
        this.errorState.set(apiErrorMessage(err) || err.message || 'Erro ao carregar');
      },
    });
  }

  reset(): void {
    this.inFlight?.unsubscribe();
    this.inFlight = null;
    this.scope = null;
    this.dataState.set(null);
    this.errorState.set(null);
    this.loadingState.set(false);
  }
}

/**
 * As leituras que a mesa faz para investigar um chamado.
 *
 * Todas batem nas rotas de operador, que reusam os mesmos use cases do
 * dashboard do lojista trocando só a origem do `storeId`. O operador lê
 * exatamente o que o lojista lê, de uma loja que ele escolhe — não existe
 * caminho de leitura paralelo, e por isso não existe um segundo lugar onde o
 * vazamento possa nascer.
 *
 * `environment` vai explícito em toda leitura que é por ambiente. Não há
 * default: um operador que investiga produção e recebe o ledger TEST em
 * silêncio tira a conclusão errada com dado certo.
 */
@Injectable({
  providedIn: 'root',
})
export class OperatorInvestigationService {
  private readonly api = inject(ApiClientService);

  readonly payments = new Section<{ payments: PaymentObject[] } & PageMeta>();
  readonly account = new Section<{ account: Account }>();
  readonly withdrawalPolicy = new Section<WithdrawalPolicy>();
  readonly transactions = new Section<{ data: TransactionObject[]; meta: PageMeta }>();
  readonly webhooks = new Section<{ webhooks: WebhookConfig[] }>();
  readonly webhookLogs = new Section<{ logs: WebhookLog[]; total: number; page: number }>();
  readonly suspicions = new Section<StoreSuspicionsPage>();
  readonly openDisputes = new Section<OffsetPage<DeskDispute>>();

  loadPayments(
    storeId: string,
    environment: ApiEnvironment,
    query: { page?: number; status?: PaymentStatus; externalId?: string } = {},
  ): void {
    const params = toHttpParams({
      environment,
      page: query.page,
      limit: 20,
      status: query.status,
      externalId: query.externalId,
    });

    this.payments.load(
      this.api.get<{ payments: PaymentObject[] } & PageMeta>(
        `/operator/stores/${storeId}/payments`,
        { params },
      ),
      `${storeId}:${environment}`,
    );
  }

  loadAccount(storeId: string, environment: ApiEnvironment): void {
    this.account.load(
      this.api.get<{ account: Account }>(`/operator/stores/${storeId}/account`, {
        params: toHttpParams({ environment }),
      }),
      `${storeId}:${environment}`,
    );
  }

  /**
   * A regra de saque e o dia da conta do ambiente. Anda junto com o saldo: é
   * com os dois que a mesa decide se dá para sacar, e quanto.
   */
  loadWithdrawalPolicy(storeId: string, environment: ApiEnvironment): void {
    this.withdrawalPolicy.load(
      this.api.get<WithdrawalPolicy>(`/operator/stores/${storeId}/withdrawal-policy`, {
        params: toHttpParams({ environment }),
      }),
      `${storeId}:${environment}`,
    );
  }

  loadTransactions(storeId: string, environment: ApiEnvironment, page = 1): void {
    this.transactions.load(
      this.api.get<{ data: TransactionObject[]; meta: PageMeta }>(
        `/operator/stores/${storeId}/transactions`,
        { params: toHttpParams({ environment, page, limit: 20 }) },
      ),
      `${storeId}:${environment}`,
    );
  }

  /**
   * Config de webhook e entregas não pedem ambiente: as duas são escopadas por
   * loja e não têm coluna de ambiente. Exigir um parâmetro que a rota depois
   * ignora seria a mesma mentira pequena que o resto disto evita.
   */
  loadWebhooks(storeId: string): void {
    this.webhooks.load(
      this.api.get<{ webhooks: WebhookConfig[] }>(`/operator/stores/${storeId}/webhooks`),
      storeId,
    );
  }

  loadWebhookLogs(storeId: string, configId?: string, page = 1): void {
    this.webhookLogs.load(
      this.api.get<{ logs: WebhookLog[]; total: number; page: number }>(
        `/operator/stores/${storeId}/webhooks/logs`,
        { params: toHttpParams({ configId, page, limit: 20 }) },
      ),
      `${storeId}:${configId ?? ''}`,
    );
  }

  /**
   * As Suspeitas da loja, da mais recente para a mais antiga, abertas e
   * resolvidas. Sem ambiente: Suspeita só existe em LIVE. Ler não grava nada na
   * trilha — a linha de investigação é a do detalhe da loja.
   */
  loadSuspicions(storeId: string, query: { limit: number; offset: number }): void {
    this.suspicions.load(
      this.api.get<StoreSuspicionsPage>(`/operator/stores/${storeId}/suspicions`, {
        params: toHttpParams({ limit: query.limit, offset: query.offset }),
      }),
      storeId,
    );
  }

  /**
   * Quantas Disputas da loja estão em aberto (OPEN e UNDER_REVIEW) no
   * ambiente. Só o total importa: a lista é a da tela de Disputas, filtrada
   * pela loja. Uma leitura pura, como as outras sub-leituras.
   */
  loadOpenDisputes(storeId: string, environment: ApiEnvironment): void {
    this.openDisputes.load(
      this.api.get<OffsetPage<DeskDispute>>('/operator/disputes', {
        params: toHttpParams({
          storeId,
          environment,
          status: OPEN_DISPUTE_STATUSES.join(','),
          limit: 1,
        }),
      }),
      `${storeId}:${environment}`,
    );
  }

  /** A linha do tempo de um pagamento. Carregada sob demanda, sem estado. */
  paymentTimeline(
    storeId: string,
    paymentId: string,
    environment: ApiEnvironment,
  ): Observable<GetPaymentTimelineResponseDto> {
    return this.api.get<GetPaymentTimelineResponseDto>(
      `/operator/stores/${storeId}/payments/${paymentId}/timeline`,
      { params: toHttpParams({ environment }) },
    );
  }

  resetAll(): void {
    this.payments.reset();
    this.account.reset();
    this.withdrawalPolicy.reset();
    this.transactions.reset();
    this.webhooks.reset();
    this.webhookLogs.reset();
    this.suspicions.reset();
    this.openDisputes.reset();
  }
}
