import { inject, Injectable, signal, type Signal } from '@angular/core';
import { finalize, Observable, type Subscription } from 'rxjs';
import type { HttpErrorResponse } from '@angular/common/http';
import { ApiClientService, apiErrorMessage, toHttpParams } from '../domain/api-contracts';
import type {
  GetPaymentTimelineResponseDto,
  PaymentObject,
  PaymentStatus,
  TransactionObject,
  WebhookConfig,
  WebhookLog,
  WithdrawalPolicy,
} from '../domain/api-contracts';
import type { OperatorSuspicion } from './operator-suspicion.service';

/**
 * Uma Suspeita da loja, como `GET /operator/stores/:id/suspicions` a devolve:
 * a mesma da lista de abertas, sem a loja ao lado (a loja é esta). Resolvida,
 * traz motivo, operador (`resolvedBy`) e data; o veredito é o `status`.
 */
export type StoreSuspicion = Omit<OperatorSuspicion, 'store'>;

export interface StoreSuspicionsPage {
  data: StoreSuspicion[];
  /** Todas as Suspeitas da loja, as páginas somadas. */
  total: number;
  limit: number;
  offset: number;
}

/** O ambiente que a mesa está investigando. Obrigatório, e sem default. */
export type OperatorEnvironment = 'TEST' | 'LIVE';

export const OPERATOR_ENVIRONMENTS: readonly OperatorEnvironment[] = ['TEST', 'LIVE'];

export interface Account {
  id: string;
  storeId: string;
  environment: OperatorEnvironment;
  available: number;
  pending: number;
  blocked: number;
  currency: string;
  updatedAt: string;
}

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

  loadPayments(
    storeId: string,
    environment: OperatorEnvironment,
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

  loadAccount(storeId: string, environment: OperatorEnvironment): void {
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
  loadWithdrawalPolicy(storeId: string, environment: OperatorEnvironment): void {
    this.withdrawalPolicy.load(
      this.api.get<WithdrawalPolicy>(`/operator/stores/${storeId}/withdrawal-policy`, {
        params: toHttpParams({ environment }),
      }),
      `${storeId}:${environment}`,
    );
  }

  loadTransactions(storeId: string, environment: OperatorEnvironment, page = 1): void {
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

  /** A linha do tempo de um pagamento. Carregada sob demanda, sem estado. */
  paymentTimeline(
    storeId: string,
    paymentId: string,
    environment: OperatorEnvironment,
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
  }
}
