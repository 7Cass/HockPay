import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { OperatorInvestigation } from './investigation';

const API = 'http://localhost:3000/api/v1';
const STORE = `${API}/operator/stores/store-1`;

/** A regra de saque como a API devolve, com o dia da conta ainda vazio. */
const POLICY = {
  policy: {
    feeInCents: 199,
    minAmountInCents: 1000,
    maxAmountInCents: 500000,
    dailyAmountLimitInCents: 1000000,
    dailyCountLimit: 10,
  },
  today: {
    requestedAmountInCents: 0,
    requestedCount: 0,
    remainingAmountInCents: 1000000,
    remainingCount: 10,
  },
};

@Component({
  standalone: true,
  imports: [OperatorInvestigation],
  template: '<app-operator-investigation [storeId]="storeId()" storeName="Ateliê Corvo" />',
})
class Host {
  readonly storeId = signal('store-1');
}

describe('OperatorInvestigation', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(url = '/operator/stores/store-1') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'operator/stores/store-1', component: Host }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, Host);

    el = harness.routeNativeElement as HTMLElement;
    await settle();
  }

  async function settle() {
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function expectRead(path: string): TestRequest {
    return httpMock.expectOne((req) => req.url === `${STORE}${path}`);
  }

  /** A contagem de Disputas em aberto da loja, que a aba de saldo lê junto. */
  function expectOpenDisputes(): TestRequest {
    return httpMock.expectOne((req) => req.url === `${API}/operator/disputes`);
  }

  function flushOpenDisputes(total = 0) {
    expectOpenDisputes().flush({ data: [], total, limit: 1, offset: 0 });
  }

  async function flushPayments(payments: unknown[] = [], meta = {}) {
    expectRead('/payments').flush({
      payments,
      total: payments.length,
      page: 1,
      limit: 20,
      totalPages: 1,
      ...meta,
    });
    await settle();
  }

  function click(selector: string) {
    el.querySelector<HTMLButtonElement>(selector)!.click();
  }

  /** Aba por rótulo, para o teste não depender da ordem. */
  function tab(label: string): HTMLButtonElement {
    return Array.from(el.querySelectorAll<HTMLButtonElement>('.seg-tabs button')).find(
      (button) => button.textContent.trim() === label,
    )!;
  }

  afterEach(() => httpMock.verify());

  it('reads payments with an explicit environment, never leaving it to a default', async () => {
    await open();

    const request = expectRead('/payments');
    expect(request.request.params.get('environment')).toBe('TEST');
    request.flush({ payments: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    await settle();

    expect(el.querySelector('[data-testid="env-note"]')?.textContent).toContain('TEST');
  });

  it('re-reads the same tab in the other environment when the desk switches', async () => {
    await open();
    await flushPayments();

    const [, live] = Array.from(el.querySelectorAll<HTMLButtonElement>('.seg-env button'));
    live.click();
    await settle();

    const request = expectRead('/payments');
    expect(request.request.params.get('environment')).toBe('LIVE');
    request.flush({ payments: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    await settle();

    expect(el.querySelector('[data-testid="env-note"]')?.textContent).toContain('LIVE');
  });

  it('reads the ledger, the withdrawal policy and the statement together on the ledger tab', async () => {
    await open();
    await flushPayments();

    tab('Saldo e extrato').click();
    await settle();

    const account = expectRead('/account');
    const policy = expectRead('/withdrawal-policy');
    const transactions = expectRead('/transactions');
    expect(account.request.params.get('environment')).toBe('TEST');
    expect(policy.request.params.get('environment')).toBe('TEST');
    expect(transactions.request.params.get('environment')).toBe('TEST');
    policy.flush(POLICY);

    account.flush({
      account: {
        id: 'acc-1',
        storeId: 'store-1',
        environment: 'TEST',
        available: 25000,
        pending: 10000,
        blocked: 0,
        currency: 'BRL',
        updatedAt: '2026-09-07T10:00:00.000Z',
      },
    });
    transactions.flush({
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 1 },
    });
    flushOpenDisputes();
    await settle();

    // Disponível + a liberar + bloqueado. O separador decimal é do locale do
    // runner, não da tela, então o teste olha o número e não a vírgula.
    const ledger = el.querySelector('[data-testid="ledger"]')!;
    expect(ledger.textContent).toMatch(/350[.,]00/);
    expect(ledger.textContent).toContain('Total no ledger TEST');
  });

  it('asks for webhooks without an environment, because they have none', async () => {
    await open();
    await flushPayments();

    tab('Webhooks').click();
    await settle();

    const configs = expectRead('/webhooks');
    const logs = expectRead('/webhooks/logs');
    expect(configs.request.params.has('environment')).toBe(false);
    expect(logs.request.params.has('environment')).toBe(false);

    configs.flush({ webhooks: [] });
    logs.flush({ logs: [], total: 0, page: 1, limit: 20 });
    await settle();
  });

  it('puts a sentence where the secret would be, not an empty field', async () => {
    await open();
    await flushPayments();

    tab('Webhooks').click();
    await settle();

    expectRead('/webhooks').flush({
      webhooks: [
        {
          id: 'hook-1',
          url: 'https://loja.example.com/hooks',
          prefix: 'whsec_abc123',
          events: ['payment.confirmed'],
          isActive: true,
          createdAt: '2026-08-01T12:00:00.000Z',
          updatedAt: '2026-08-01T12:00:00.000Z',
        },
      ],
    });
    expectRead('/webhooks/logs').flush({ logs: [], total: 0, page: 1, limit: 20 });
    await settle();

    const secret = el.querySelector('[data-testid="secret-field"]')!;
    expect(secret.textContent?.trim()).toBe('não visível para operador');
    expect(el.querySelector('[data-testid="secret-notice"]')?.textContent).toContain(
      'não é visível para operador',
    );
    expect(el.textContent).toContain('whsec_abc123');
  });

  it('opens a payment timeline in the environment being investigated', async () => {
    await open();
    await flushPayments([
      {
        id: 'pay-1',
        amount: 10000,
        fee: 165,
        netAmount: 9835,
        status: 'CONFIRMED',
        description: 'Camiseta',
        createdAt: '2026-09-05T12:00:00.000Z',
      },
    ]);

    click('tbody tr.is-clickable');
    await settle();

    const request = expectRead('/payments/pay-1/timeline');
    expect(request.request.params.get('environment')).toBe('TEST');
    request.flush({
      timeline: [
        {
          id: 'e1',
          type: 'payment.created',
          status: 'completed',
          title: 'Cobrança criada',
          occurredAt: '2026-09-05T12:00:00.000Z',
        },
      ],
    });
    await settle();

    expect(el.querySelector('adm-sheet adm-timeline .label')?.textContent?.trim()).toBe(
      'Cobrança criada',
    );
  });

  async function openLedger(
    url: string,
    available: number,
    environment = 'TEST',
    policy: unknown = POLICY,
    openDisputes = 0,
  ) {
    await open(url);
    await flushPayments();

    tab('Saldo e extrato').click();
    await settle();

    expectRead('/account').flush({
      account: {
        id: 'acc-1',
        storeId: 'store-1',
        environment,
        available,
        pending: 0,
        blocked: 0,
        currency: 'BRL',
        updatedAt: '2026-09-07T10:00:00.000Z',
      },
    });
    const policyRead = expectRead('/withdrawal-policy');
    if (policy) {
      policyRead.flush(policy);
    } else {
      policyRead.flush(
        { error: { code: 'INTERNAL_ERROR', message: 'boom' } },
        { status: 500, statusText: 'Server Error' },
      );
    }
    expectRead('/transactions').flush({
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 1 },
    });
    flushOpenDisputes(openDisputes);
    await settle();
  }

  it('opens the withdrawal on the ledger of the environment on screen', async () => {
    await openLedger('/operator/stores/store-1?env=LIVE', 25000, 'LIVE');

    click('[data-testid="open-withdraw"]');
    await settle();

    expectRead('/bank-accounts').flush({ bankAccounts: [] });
    await settle();

    const sheet = el.querySelector('app-operator-withdraw-sheet')!;
    expect(sheet.textContent).toContain('Ateliê Corvo · ledger LIVE');
    expect(sheet.textContent).toMatch(/250[.,]00/);
  });

  it('counts the open Disputas of the store in the environment on screen, OPEN and UNDER_REVIEW', async () => {
    await open('/operator/stores/store-1?env=LIVE');
    await flushPayments();

    tab('Saldo e extrato').click();
    await settle();

    const count = expectOpenDisputes();
    expect(count.request.params.get('storeId')).toBe('store-1');
    expect(count.request.params.get('environment')).toBe('LIVE');
    expect(count.request.params.get('status')).toBe('OPEN,UNDER_REVIEW');
    expect(count.request.params.get('limit')).toBe('1');
    count.flush({ data: [], total: 2, limit: 1, offset: 0 });
    expectRead('/account').flush({
      account: {
        id: 'acc-1',
        storeId: 'store-1',
        environment: 'LIVE',
        available: 1000,
        pending: 0,
        blocked: 10000,
        currency: 'BRL',
        updatedAt: '2026-09-07T10:00:00.000Z',
      },
    });
    expectRead('/withdrawal-policy').flush(POLICY);
    expectRead('/transactions').flush({
      data: [],
      meta: { page: 1, limit: 20, total: 0, totalPages: 1 },
    });
    await settle();

    const disputes = el.querySelector('[data-testid="open-disputes"]')!;
    expect(disputes.textContent).toContain('2');
    const link = disputes.querySelector<HTMLAnchorElement>('a')!;
    expect(link.getAttribute('href')).toContain('/operator/disputes?');
    expect(link.getAttribute('href')).toContain('storeId=store-1');
    expect(link.getAttribute('href')).toContain('env=LIVE');
    expect(link.getAttribute('href')).toContain('status=active');
    expect(el.querySelector('[data-testid="negative-available"]')).toBeNull();
  });

  it('puts a negative available in evidence, with what covers it', async () => {
    await openLedger('/operator/stores/store-1', -11500, 'TEST', POLICY, 1);

    const notice = el.querySelector('[data-testid="negative-available"]')!;
    expect(notice.textContent).toMatch(/-?R\$\s*-?115[.,]00/);
    expect(notice.textContent).toContain('as próximas liberações cobrem primeiro esse valor');
    expect(el.querySelector('[data-testid="open-disputes"]')?.textContent).toContain('1');
  });

  it('does not offer a withdrawal below the minimum a withdrawal can be', async () => {
    await openLedger('/operator/stores/store-1', 500);

    const button = el.querySelector<HTMLButtonElement>('[data-testid="open-withdraw"]')!;
    expect(button.disabled).toBe(true);
    expect(el.querySelector('.ledger-actions')?.textContent).toContain('abaixo do mínimo');
  });

  it('does not offer a withdrawal when the store already spent the day', async () => {
    // O dia é da conta: o lojista pode ter gastado os saques antes do chamado.
    await openLedger('/operator/stores/store-1', 25000, 'TEST', {
      ...POLICY,
      today: { ...POLICY.today, requestedCount: 10, remainingCount: 0 },
    });

    const button = el.querySelector<HTMLButtonElement>('[data-testid="open-withdraw"]')!;
    expect(button.disabled).toBe(true);
    expect(el.querySelector('.ledger-actions')?.textContent).toContain('10 saques do dia');
  });

  it('does not withdraw without the policy, instead of warning with numbers it does not have', async () => {
    await openLedger('/operator/stores/store-1', 25000, 'TEST', null);

    const button = el.querySelector<HTMLButtonElement>('[data-testid="open-withdraw"]')!;
    expect(button.disabled).toBe(true);
    expect(el.querySelector('.ledger-actions')?.textContent).toContain('regra de saque');
  });

  async function openTimelineOf(payment: Record<string, unknown>, refunds: unknown[] = []) {
    await openTimelineRead(payment);

    expectRead('/payments/pay-1/timeline').flush({ timeline: [], refunds });
    await settle();
  }

  /** Abre a linha do tempo e para antes de a leitura dela voltar. */
  async function openTimelineRead(payment: Record<string, unknown>) {
    await open();
    await flushPayments([
      {
        id: 'pay-1',
        amount: 10000,
        fee: 165,
        netAmount: 9835,
        description: 'Camiseta',
        createdAt: '2026-09-05T12:00:00.000Z',
        ...payment,
      },
    ]);

    click('tbody tr.is-clickable');
    await settle();
  }

  it('offers a refund from the timeline of a payment that still has something to return', async () => {
    await openTimelineOf({ status: 'CONFIRMED', totalRefunded: 2500 });

    click('[data-testid="open-refund"]');
    await settle();

    const sheet = el.querySelector('app-operator-refund-sheet')!;
    expect(sheet.textContent).toContain('Ateliê Corvo · ledger TEST');
    expect(sheet.querySelector<HTMLInputElement>('#rf-amount')!.value).toBe('75,00');
  });

  it('waits for the timeline before offering a refund, because the preview needs its refunds', async () => {
    await openTimelineRead({ status: 'CONFIRMED', totalRefunded: 5000 });

    expect(el.querySelector('[data-testid="open-refund"]')).toBeNull();

    expectRead('/payments/pay-1/timeline').flush({
      timeline: [],
      refunds: [
        { id: 'rf-0', paymentId: 'pay-1', amount: 5000, feeRefunded: 83, status: 'PROCESSED' },
      ],
    });
    await settle();

    click('[data-testid="open-refund"]');
    await settle();

    const reason = el.querySelector<HTMLTextAreaElement>('#rf-reason')!;
    reason.value = 'Chamado 5102';
    reason.dispatchEvent(new Event('input'));
    await settle();
    click('[data-testid="refund-review"]');
    await settle();

    // O resto da taxa de 1,65 depois dos 0,83 que o primeiro estorno devolveu.
    const summary = el.querySelector('[data-testid="refund-confirm"]')!;
    expect(summary.textContent).toMatch(/0[.,]82/);
  });

  it('offers no refund for a payment already returned in full', async () => {
    await openTimelineOf({ status: 'REFUNDED', totalRefunded: 10000 });

    expect(el.querySelector('[data-testid="open-refund"]')).toBeNull();
  });

  it('offers no refund for a payment that never confirmed', async () => {
    await openTimelineOf({ status: 'PENDING' });

    expect(el.querySelector('[data-testid="open-refund"]')).toBeNull();
  });

  it('shows the method of each payment, and the card tail and decline reason on a card', async () => {
    await open();
    await flushPayments([
      {
        id: 'pay-pix',
        amount: 10000,
        fee: 165,
        netAmount: 9835,
        status: 'CONFIRMED',
        paymentMethod: 'PIX',
        createdAt: '2026-09-05T12:00:00.000Z',
      },
      {
        id: 'pay-card',
        amount: 10000,
        fee: 165,
        netAmount: 9835,
        status: 'FAILED',
        paymentMethod: 'CREDIT_CARD',
        card: { brand: 'VISA', last4: '0002', expMonth: 12, expYear: 2029 },
        failedReason: 'insufficient_funds',
        createdAt: '2026-09-05T12:01:00.000Z',
      },
    ]);

    const [pix, card] = Array.from(el.querySelectorAll('tbody tr')).map((row) =>
      row.querySelector('[data-col="method"]')?.textContent?.replace(/\s+/g, ' ').trim(),
    );

    expect(pix).toBe('Pix');
    expect(card).toContain('Cartão de crédito');
    expect(card).toContain('Visa •••• 0002');
    expect(card).toContain('insufficient_funds');
    // "Cobrança Pix" não é mais o nome de todo pagamento sem descrição.
    expect(el.querySelector('tbody')?.textContent).not.toContain('Cobrança Pix');
  });

  it('opens a card payment timeline with the method, the tail and the decline reason', async () => {
    await openTimelineOf({
      status: 'FAILED',
      description: undefined,
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'MASTERCARD', last4: '4444', expMonth: 7, expYear: 2029 },
      failedReason: 'stolen_card',
    });

    const sheet = el.querySelector('adm-sheet [data-testid="payment-method"]')!;
    expect(sheet.textContent).toContain('Cartão de crédito');
    expect(sheet.textContent).toContain('Mastercard •••• 4444');
    expect(sheet.textContent).toContain('stolen_card');
  });

  describe('expected release', () => {
    const zone = process.env['TZ'];

    afterEach(() => {
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    });

    it('shows on the timeline the day in Brasilia, in a browser of another zone', async () => {
      // A virada de 30/12 em Brasília: em Manaus ainda é 29/12, 23h.
      const expectedReleaseAt = '2026-12-30T03:00:00.000Z';
      process.env['TZ'] = 'America/Manaus';
      expect(new Date(expectedReleaseAt).getDate()).toBe(29);

      await openTimelineOf({ status: 'CONFIRMED', expectedReleaseAt });

      const fact = el.querySelector('adm-sheet [data-testid="expected-release"]')!;
      expect(fact.textContent).toContain('Liberação prevista');
      expect(fact.textContent).toContain('30/12/26');
    });

    it('leaves it out of a payment that has no date', async () => {
      await openTimelineOf({ status: 'PENDING' });

      expect(el.querySelector('[data-testid="expected-release"]')).toBeNull();
    });
  });

  it('refunds an approved card payment from its timeline, as it refunds a Pix', async () => {
    await openTimelineOf({
      status: 'CONFIRMED',
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '4242', expMonth: 12, expYear: 2029 },
    });

    click('[data-testid="open-refund"]');
    await settle();

    const sheet = el.querySelector('app-operator-refund-sheet')!;
    expect(sheet.querySelector<HTMLInputElement>('#rf-amount')!.value).toBe('100,00');
    expect(sheet.textContent).toContain('Visa •••• 4242');
  });

  it('offers no route to API keys, because none exists', async () => {
    await open();
    await flushPayments();

    const labels = Array.from(el.querySelectorAll('.seg-tabs button')).map((b) =>
      b.textContent.trim(),
    );

    expect(labels).toEqual(['Pagamentos', 'Saldo e extrato', 'Webhooks']);
    expect(el.textContent?.toLowerCase()).not.toContain('chave de api');
  });
});
