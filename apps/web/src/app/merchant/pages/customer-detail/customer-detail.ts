import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

import {
  addressLine,
  customerCommands,
  customerName,
  customerPaymentsResource,
  customerReceiptsResource,
  customerResource,
  locationLine,
} from '../../data/customers';
import { toApiFailure } from '../../domain/api-error';
import {
  type CustomerDraft,
  type CustomerField,
  customerChanges,
  customerDraft,
  customerErrors,
} from '../../domain/customer-form';
import { PaymentStatus } from '../../domain/api-contracts';
import {
  MerButton,
  MerChip,
  MerCopy,
  MerField,
  MerNotice,
  MerPageHeader,
  MerPageState,
  MerPanel,
  MerStat,
  MerTable,
  MerToastService,
} from '../../ui';

/**
 * O cliente: quem é, e o que já moveu.
 *
 * A pergunta que traz alguém aqui é quase sempre a mesma — "esta pessoa já
 * comprou?" —, então o que ocupa a tela são as duas listas dela. O cadastro
 * fica ao lado, e não em cima.
 *
 * O cadastro se corrige aqui mesmo: "Editar" troca o painel por um formulário,
 * no padrão do perfil da loja em Configurações. Documento e `externalId`
 * aparecem e não se editam, e o aviso lembra que o cliente é da loja inteira —
 * a mesma ficha vale em TEST e em LIVE.
 */
@Component({
  selector: 'app-console-customer-detail',
  standalone: true,
  imports: [
    MerButton,
    MerChip,
    MerCopy,
    MerField,
    MerNotice,
    MerPageHeader,
    MerPageState,
    MerPanel,
    MerStat,
    MerTable,
  ],
  templateUrl: './customer-detail.html',
  styleUrl: './customer-detail.css',
})
export class ConsoleCustomerDetail {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly commands = customerCommands();
  private readonly toast = inject(MerToastService);

  protected readonly id = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );

  protected readonly detail = customerResource(this.id);
  protected readonly payments = customerPaymentsResource(this.id);
  protected readonly receipts = customerReceiptsResource(this.id);

  protected readonly customer = computed(() => this.detail.value().customer);
  protected readonly name = computed(() => customerName(this.customer()));
  protected readonly address = computed(() => addressLine(this.customer()));
  protected readonly location = computed(() => locationLine(this.customer()));

  protected readonly failure = computed(() => {
    const error = this.detail.error();
    return error ? toApiFailure(error) : null;
  });

  protected readonly metadata = computed(() =>
    Object.entries(this.customer().metadata ?? {}).map(([key, value]) => ({
      key,
      value: typeof value === 'string' ? value : JSON.stringify(value),
    })),
  );

  /** O que este cliente já pagou, no que veio nas dez últimas cobranças. */
  protected readonly paid = computed(() =>
    this.payments
      .value()
      .payments.filter(
        (payment) =>
          payment.status === PaymentStatus.CONFIRMED || payment.status === PaymentStatus.RELEASED,
      )
      .reduce((total, payment) => total + payment.amount, 0),
  );

  /* ── Edição do cadastro ─────────────────────────────────────────────── */

  /** O rascunho aberto, ou `null` quando o painel só mostra. */
  protected readonly draft = signal<CustomerDraft | null>(null);
  protected readonly saving = signal(false);
  protected readonly formError = signal('');

  /** O erro de campo só aparece depois do primeiro Salvar, e daí em diante ao vivo. */
  private readonly tried = signal(false);

  protected readonly errors = computed(() => {
    const draft = this.draft();
    return draft && this.tried() ? customerErrors(draft) : {};
  });

  protected edit(): void {
    this.draft.set(customerDraft(this.customer()));
    this.tried.set(false);
    this.formError.set('');
  }

  protected cancel(): void {
    this.draft.set(null);
    this.formError.set('');
  }

  protected setField(field: CustomerField, value: string): void {
    const draft = this.draft();
    if (draft) this.draft.set({ ...draft, [field]: value });
  }

  protected async save(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.saving()) return;

    this.tried.set(true);
    if (Object.keys(customerErrors(draft)).length > 0) return;

    const changes = customerChanges(this.customer(), draft);
    if (Object.keys(changes).length === 0) {
      this.cancel();
      return;
    }

    this.saving.set(true);
    const result = await this.commands.update(this.customer().id, changes);
    this.saving.set(false);

    if (!result.ok) {
      this.formError.set(result.failure.message);
      return;
    }

    // A resposta é o cadastro gravado: ela entra no lugar do que estava na tela.
    this.detail.set({ customer: result.value.customer });
    this.draft.set(null);
    this.formError.set('');
    this.toast.ok('Cadastro atualizado.');
  }

  protected reload(): void {
    this.detail.reload();
    this.payments.reload();
    this.receipts.reload();
  }

  protected openPayment(id: string): void {
    void this.router.navigate(['/dashboard/payments', id]);
  }

  protected openReceipt(id: string): void {
    void this.router.navigate(['/dashboard/receipts', id]);
  }

  protected money(cents: number): string {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  /*
   * `string | Date` não é folga: a costura entrega as duas formas. `PaymentObject`
   * vem do serviço antigo com `createdAt: Date`, e os tipos que a camada de dados
   * do console declara usam `string`, que é o que o JSON traz. Quem escolhe é
   * quem chama, e o `new Date` aceita os dois.
   */
  protected when(value?: string | Date): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected day(value?: string | Date): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
}
