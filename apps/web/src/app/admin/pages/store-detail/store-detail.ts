import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCcw } from '@ng-icons/lucide';
import { Subscription } from 'rxjs';

import {
  COMMERCIAL_TERMS_RANGE,
  OperatorStoreService,
} from '../../services/operator-store.service';
import {
  AdmButton,
  AdmChip,
  AdmCopy,
  AdmFact,
  AdmFacts,
  AdmField,
  AdmPageHeader,
  AdmPageState,
  AdmPanel,
  AdmTable,
  AdmToastService,
} from '../../ui';
import {
  COMMERCIAL_TERMS_METHODS,
  apiErrorMessage,
  paymentMethodLabel,
  type CommercialTerms,
  type CommercialTermsMethod,
  type MethodTerms,
} from '../../domain/api-contracts';
import { OperatorInvestigation } from './investigation/investigation';
import { OperatorStoreSuspicions } from './suspicions/store-suspicions';
import { LIVE_STATUS_LABEL, LIVE_STATUS_TONE } from '../../domain/live-status';

type TermsField = keyof MethodTerms;

/** O formulário é texto: um campo vazio não vale zero. */
type TermsDraft = Record<CommercialTermsMethod, Record<TermsField, string>>;

const TERMS_FIELDS = ['feePercent', 'feeFixed', 'releaseDays'] as const satisfies TermsField[];

const EMPTY_DRAFT: Record<TermsField, string> = { feePercent: '', feeFixed: '', releaseDays: '' };

/**
 * A loja aberta pela mesa.
 *
 * Abrir esta tela grava `store.investigated` na trilha — o GET do detalhe é o
 * ponto de entrada de qualquer investigação, e é ele que escreve. Vale para
 * quem veio ajustar a taxa também: a linha diz que a loja foi aberta, e a
 * mudança de condição comercial deixa a sua própria linha depois.
 */
@Component({
  selector: 'app-operator-store-detail',
  standalone: true,
  imports: [
    CurrencyPipe,
    DatePipe,
    DecimalPipe,
    NgIcon,
    AdmButton,
    AdmChip,
    AdmCopy,
    AdmFact,
    AdmFacts,
    AdmField,
    AdmPageHeader,
    AdmPageState,
    AdmPanel,
    AdmTable,
    OperatorInvestigation,
    OperatorStoreSuspicions,
  ],
  providers: [provideIcons({ lucideRefreshCcw })],
  templateUrl: './store-detail.html',
  styleUrl: './store-detail.css',
})
export class OperatorStoreDetail implements OnInit, OnDestroy {
  protected readonly desk = inject(OperatorStoreService);
  private readonly toast = inject(AdmToastService);
  private readonly route = inject(ActivatedRoute);
  private routeSub?: Subscription;

  protected readonly statusLabel = LIVE_STATUS_LABEL;
  protected readonly statusTone = LIVE_STATUS_TONE;
  protected readonly range = COMMERCIAL_TERMS_RANGE;
  protected readonly methods = COMMERCIAL_TERMS_METHODS;
  protected readonly methodLabel = paymentMethodLabel;

  protected readonly storeId = signal('');
  protected readonly reason = signal('');
  protected readonly isSaving = signal(false);

  protected readonly draft = signal<TermsDraft>(perMethod(() => EMPTY_DRAFT));

  constructor() {
    // A loja chega depois da tela; o rascunho começa na condição de hoje.
    effect(() => {
      const store = this.desk.store();
      if (!store) return;

      this.draft.set(draftOf(store.commercialTerms));
    });
  }

  ngOnInit(): void {
    this.routeSub = this.route.paramMap.subscribe((params) => {
      const id = params.get('id') ?? '';
      this.storeId.set(id);
      this.reason.set('');
      if (id) this.desk.loadStore(id);
    });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
  }

  protected reload(): void {
    if (this.storeId()) this.desk.loadStore(this.storeId());
  }

  protected setField(method: CommercialTermsMethod, field: TermsField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, [method]: { ...draft[method], [field]: value } }));
  }

  protected setReason(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }

  /** A condição inteira do rascunho, ou `null` enquanto algum campo não for um número. */
  protected readonly parsed = computed<CommercialTerms | null>(() => {
    const complete = this.methods.every((method) =>
      TERMS_FIELDS.every((field) => this.typed(method, field) !== null),
    );
    if (!complete) return null;

    return perMethod((method) => ({
      feePercent: Number(this.typed(method, 'feePercent')),
      feeFixed: Number(this.typed(method, 'feeFixed')),
      releaseDays: Number(this.typed(method, 'releaseDays')),
    }));
  });

  protected readonly changed = computed(() => this.someField((m, f) => this.fieldChanged(m, f)));

  private readonly hasOutOfRange = computed(() =>
    this.someField((method, field) => this.outOfRange(method, field)),
  );

  protected readonly canSave = computed(
    () =>
      !!this.parsed() &&
      !this.hasOutOfRange() &&
      this.changed() &&
      this.reason().trim().length > 0 &&
      !this.isSaving(),
  );

  /*
   * Cada campo responde por si, e não pelo formulário inteiro: um campo vazio na
   * linha do Pix não pode apagar o aviso de fora da faixa na do cartão.
   */
  protected fieldChanged(method: CommercialTermsMethod, field: TermsField): boolean {
    const store = this.desk.store();
    const value = this.typed(method, field);
    return !!store && value !== null && value !== store.commercialTerms[method][field];
  }

  protected outOfRange(method: CommercialTermsMethod, field: TermsField): boolean {
    const value = this.typed(method, field);
    if (value === null) return false;
    return (
      !inRange(value, this.range[field]) || (field !== 'feePercent' && !Number.isInteger(value))
    );
  }

  protected days(value: number): string {
    return value === 1 ? '1 dia' : `${value} dias`;
  }

  private typed(method: CommercialTermsMethod, field: TermsField): number | null {
    return toNumber(this.draft()[method][field]);
  }

  private someField(test: (method: CommercialTermsMethod, field: TermsField) => boolean): boolean {
    return this.methods.some((method) => TERMS_FIELDS.some((field) => test(method, field)));
  }

  protected discard(): void {
    const store = this.desk.store();
    if (!store) return;

    this.draft.set(draftOf(store.commercialTerms));
    this.reason.set('');
  }

  protected save(): void {
    const terms = this.parsed();
    if (!terms || !this.canSave()) return;

    // O rascunho vem da loja carregada, e a rota pode já apontar para outra:
    // gravar a condição de uma na outra é o erro que isto existe para impedir.
    const storeId = this.desk.store()?.id;
    if (!storeId || storeId !== this.storeId()) return;

    this.isSaving.set(true);

    const input = { commercialTerms: terms, reason: this.reason().trim() };

    this.desk.updateCommercialTerms(storeId, input).subscribe({
      next: () => {
        this.isSaving.set(false);
        this.reason.set('');
        this.toast.ok(
          'Condição comercial registrada.',
          'A trilha guarda o antes, o depois e o motivo.',
        );
      },
      error: (err: HttpErrorResponse) => {
        this.isSaving.set(false);
        this.toast.bad(apiErrorMessage(err) || 'Não foi possível mudar a condição.');
      },
    });
  }
}

/** Um valor por método da condição, qualquer que seja a lista de métodos. */
function perMethod<T>(
  valueOf: (method: CommercialTermsMethod) => T,
): Record<CommercialTermsMethod, T> {
  return Object.fromEntries(
    COMMERCIAL_TERMS_METHODS.map((method) => [method, valueOf(method)]),
  ) as Record<CommercialTermsMethod, T>;
}

function draftOf(terms: CommercialTerms): TermsDraft {
  return perMethod((method) => ({
    feePercent: String(terms[method].feePercent),
    feeFixed: String(terms[method].feeFixed),
    releaseDays: String(terms[method].releaseDays),
  }));
}

function toNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function inRange(value: number, range: { min: number; max: number }): boolean {
  return value >= range.min && value <= range.max;
}
