import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideGavel, lucideRefreshCcw } from '@ng-icons/lucide';
import { Subscription } from 'rxjs';

import { apiErrorMessage, cardLabel, type ApiEnvironment } from '../../domain/api-contracts';
import {
  DISPUTE_DECIDER_LABEL,
  DISPUTE_STATUS_LABEL,
  DISPUTE_STATUS_TONE,
  OPEN_DISPUTE_STATUSES,
  disputeReasonLabel,
  type DeskDispute,
  type DisputeOutcome,
  type DisputeStatus,
} from '../../domain/dispute';
import { pageRange } from '../../domain/pagination';
import { OperatorDisputeService } from '../../services/operator-dispute.service';
import {
  AdmButton,
  AdmChip,
  AdmCopy,
  AdmFact,
  AdmFacts,
  AdmField,
  AdmNotice,
  AdmPageHeader,
  AdmPageState,
  AdmPagination,
  AdmPanel,
  AdmSegmented,
  type AdmSegmentedOption,
  AdmSheet,
  AdmSkeletonRows,
  AdmTable,
  AdmToastService,
} from '../../ui';
import { offsetFrom, urlParams } from '../url-params';

const LIMIT = 50;

/** `active` é "em aberto": OPEN e UNDER_REVIEW juntos, o que a loja mostra. */
type StatusFilter = 'all' | 'active' | DisputeStatus;
type EnvironmentFilter = 'all' | ApiEnvironment;

const STATUS_FILTERS: readonly AdmSegmentedOption<StatusFilter>[] = [
  { value: 'all', label: 'Todas' },
  { value: 'active', label: 'Em aberto', hint: 'Abertas e em análise' },
  { value: 'UNDER_REVIEW', label: 'Em análise', hint: 'O lojista respondeu; a mesa decide' },
  { value: 'OPEN', label: 'Abertas', hint: 'Esperando a Evidência do lojista' },
  { value: 'WON', label: 'Ganhas' },
  { value: 'LOST', label: 'Perdidas' },
];

const ENVIRONMENT_FILTERS: readonly AdmSegmentedOption<EnvironmentFilter>[] = [
  { value: 'all', label: 'Todos' },
  { value: 'TEST', label: 'TEST' },
  { value: 'LIVE', label: 'LIVE' },
];

interface OutcomeSpec {
  outcome: DisputeOutcome;
  label: string;
  consequence: string;
}

/** Os dois desfechos, e o que cada um faz com o dinheiro da loja. */
const OUTCOMES: readonly OutcomeSpec[] = [
  {
    outcome: 'WON',
    label: 'Ganha',
    consequence:
      'A loja ganha: o valor volta do bloqueado ao disponível. A Tarifa de Disputa não volta. Não dá para desfazer.',
  },
  {
    outcome: 'LOST',
    label: 'Perdida',
    consequence:
      'A loja perde: o valor sai do bloqueado de vez, e nem a tarifa nem a taxa do pagamento voltam. Não dá para desfazer.',
  },
];

/**
 * As Disputas de todas as lojas, para a mesa trabalhar a fila e decidir.
 *
 * A fila mistura lojas e ambientes quando nada a estreita, e os filtros moram
 * na URL (status, ambiente e loja), como o resto da mesa. O detalhe mostra o
 * que a mesa precisa para decidir: o pagamento, o motivo cru do emissor, o
 * prazo e a Evidência do lojista.
 *
 * Decidir só aparece em análise: uma Disputa aberta ainda é do lojista, que
 * tem o prazo inteiro para responder. O motivo é obrigatório (e exigido de
 * novo no use case), e vai para a Trilha da mesa com o desfecho e a Disputa.
 */
@Component({
  selector: 'app-operator-disputes',
  standalone: true,
  imports: [
    CurrencyPipe,
    DatePipe,
    NgIcon,
    RouterLink,
    AdmButton,
    AdmChip,
    AdmCopy,
    AdmFact,
    AdmFacts,
    AdmField,
    AdmNotice,
    AdmPageHeader,
    AdmPageState,
    AdmPagination,
    AdmPanel,
    AdmSegmented,
    AdmSheet,
    AdmSkeletonRows,
    AdmTable,
  ],
  providers: [provideIcons({ lucideGavel, lucideRefreshCcw })],
  templateUrl: './disputes.html',
  styleUrl: './disputes.css',
})
export class OperatorDisputesPage implements OnInit, OnDestroy {
  protected readonly disputes = inject(OperatorDisputeService);
  private readonly url = urlParams();
  private readonly toast = inject(AdmToastService);
  private routeSub?: Subscription;

  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly environmentFilters = ENVIRONMENT_FILTERS;
  protected readonly outcomes = OUTCOMES;
  protected readonly statusLabel = DISPUTE_STATUS_LABEL;
  protected readonly statusTone = DISPUTE_STATUS_TONE;
  protected readonly deciderLabel = DISPUTE_DECIDER_LABEL;
  protected readonly reasonLabel = disputeReasonLabel;
  protected readonly cardOf = cardLabel;

  protected readonly status = signal<StatusFilter>('all');
  protected readonly environment = signal<EnvironmentFilter>('all');
  protected readonly storeId = signal<string | null>(null);
  protected readonly offset = signal(0);

  /** A Disputa aberta no painel, e se ela ainda está sendo lida. */
  protected readonly detail = signal<DeskDispute | null>(null);
  protected readonly isDetailLoading = signal(false);

  /** O desfecho que o painel está pedindo motivo para. */
  protected readonly pending = signal<OutcomeSpec | null>(null);
  protected readonly reason = signal('');
  protected readonly isDeciding = signal(false);

  protected readonly range = computed(() =>
    pageRange({
      offset: this.offset(),
      count: this.disputes.disputes().length,
      total: this.disputes.total(),
      limit: LIMIT,
    }),
  );

  /** O nome da loja filtrada, quando a lista já o trouxe; senão, o id. */
  protected readonly storeName = computed(() => {
    const storeId = this.storeId();
    if (!storeId) return null;
    const item = this.disputes.disputes().find((dispute) => dispute.store.id === storeId);
    return item?.store.name ?? storeId;
  });

  ngOnInit(): void {
    this.routeSub = this.url.changes.subscribe((params) => {
      this.status.set(parseStatus(params.get('status')));
      this.environment.set(parseEnvironment(params.get('env')));
      this.storeId.set(params.get('storeId') || null);
      this.offset.set(offsetFrom(params));
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
  }

  protected reload(): void {
    this.load();
  }

  protected selectStatus(status: StatusFilter): void {
    this.url.set({ status: status === 'all' ? null : status, offset: null });
  }

  protected selectEnvironment(environment: EnvironmentFilter): void {
    this.url.set({ env: environment === 'all' ? null : environment, offset: null });
  }

  protected clearStore(): void {
    this.url.set({ storeId: null, offset: null });
  }

  protected goToOffset(offset: number): void {
    this.url.goToOffset(offset);
  }

  protected openDetail(dispute: DeskDispute): void {
    this.pending.set(null);
    this.reason.set('');
    this.detail.set(dispute);
    this.isDetailLoading.set(true);

    // A linha pode estar velha: o painel decide sobre a Disputa como ela é agora.
    this.disputes.get(dispute.id).subscribe({
      next: (fresh) => {
        this.isDetailLoading.set(false);
        if (this.detail()?.id === fresh.id) this.detail.set(fresh);
      },
      error: (err: HttpErrorResponse) => {
        this.isDetailLoading.set(false);
        this.detail.set(null);
        this.toast.bad(apiErrorMessage(err) || 'Não foi possível abrir a Disputa.');
      },
    });
  }

  protected closeDetail(): void {
    if (this.isDeciding()) return;
    this.detail.set(null);
    this.pending.set(null);
  }

  protected ask(spec: OutcomeSpec): void {
    this.reason.set('');
    this.pending.set(spec);
  }

  protected cancelDecision(): void {
    if (this.isDeciding()) return;
    this.pending.set(null);
  }

  protected setReason(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }

  protected confirm(): void {
    const dispute = this.detail();
    const spec = this.pending();
    const reason = this.reason().trim();

    if (!dispute || !spec || this.isDeciding()) return;

    if (!reason) {
      this.toast.bad('O motivo é obrigatório — ele é a trilha.');
      return;
    }

    this.isDeciding.set(true);

    this.disputes.decide(dispute, spec.outcome, reason).subscribe({
      next: (decided) => {
        this.isDeciding.set(false);
        this.pending.set(null);
        // A decisão volta sem a loja; o painel continua sendo da mesma.
        this.detail.set({ ...decided, store: dispute.store });
        this.toast.ok(
          `${dispute.store.name}: Disputa ${DISPUTE_STATUS_LABEL[decided.status].toLowerCase()}.`,
          'A linha já está na trilha, com o desfecho e o motivo.',
        );
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.isDeciding.set(false);
        this.toast.bad(apiErrorMessage(err) || 'Não foi possível registrar a decisão.');
        if (err.status === 409) {
          // Outro operador decidiu antes, ou o prazo fechou: o painel está velho.
          this.pending.set(null);
          this.openDetail(dispute);
          this.load();
        }
      },
    });
  }

  private load(): void {
    const status = this.status();
    const environment = this.environment();
    this.disputes.load({
      statuses:
        status === 'all' ? undefined : status === 'active' ? OPEN_DISPUTE_STATUSES : [status],
      environment: environment === 'all' ? undefined : environment,
      storeId: this.storeId() ?? undefined,
      limit: LIMIT,
      offset: this.offset(),
    });
  }
}

function parseStatus(value: string | null): StatusFilter {
  return STATUS_FILTERS.some((filter) => filter.value === value) ? (value as StatusFilter) : 'all';
}

function parseEnvironment(value: string | null): EnvironmentFilter {
  return value === 'TEST' || value === 'LIVE' ? value : 'all';
}
