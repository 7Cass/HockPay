import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { DeskDispute } from '../../domain/dispute';
import { OperatorDisputesPage } from './disputes';

const API = 'http://localhost:3000/api/v1';

function dispute(overrides: Partial<DeskDispute> = {}): DeskDispute {
  return {
    id: 'dispute-1',
    storeId: 'store-1',
    environment: 'TEST',
    paymentId: 'pay-1',
    status: 'UNDER_REVIEW',
    reason: 'product_not_received',
    amount: 10000,
    fee: 1500,
    currency: 'BRL',
    respondBy: '2026-12-18T15:00:00.000Z',
    evidence: {
      text: 'Entregue com rastreio, assinado pela compradora.',
      trackingCode: 'BR123456789',
      deliveredAt: '2026-12-02T00:00:00.000Z',
      orderUrl: 'https://loja.example/pedidos/42',
      submittedAt: '2026-12-12T10:00:00.000Z',
    },
    decision: null,
    openedAt: '2026-12-11T15:00:00.000Z',
    closedAt: null,
    updatedAt: '2026-12-12T10:00:00.000Z',
    payment: {
      id: 'pay-1',
      status: 'CONFIRMED' as DeskDispute['payment']['status'],
      amount: 10000,
      totalRefunded: 0,
      currency: 'BRL',
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '4242', expMonth: 12, expYear: 2030 },
      externalId: 'pedido-42',
      description: 'Camiseta',
      paidAt: '2026-12-01T12:00:00.000Z',
    },
    store: { id: 'store-1', name: 'Ateliê Corvo', slug: 'atelie-corvo' },
    ...overrides,
  };
}

describe('OperatorDisputesPage', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(url = '/operator/disputes', data: DeskDispute[] = [dispute()]) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'operator/disputes', component: OperatorDisputesPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, OperatorDisputesPage);
    el = harness.routeNativeElement as HTMLElement;

    return flushList(data);
  }

  async function flushList(data: DeskDispute[] = [dispute()]): Promise<TestRequest> {
    const request = httpMock.expectOne((req) => req.url === `${API}/operator/disputes`);
    request.flush({ data, total: data.length, limit: 50, offset: 0 });
    await settle();
    return request;
  }

  async function settle() {
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function cell(row: Element, name: string): string {
    return (
      row.querySelector(`[data-col="${name}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    );
  }

  function text(node: Element | null): string {
    return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  function sheet() {
    return el.querySelector('adm-sheet');
  }

  function filterButton(group: string, label: string): HTMLButtonElement {
    return Array.from(
      el.querySelectorAll<HTMLButtonElement>(`[data-testid="${group}"] button`),
    ).find((button) => text(button).startsWith(label))!;
  }

  /** Abre o detalhe da primeira linha e devolve a leitura dele já respondida. */
  async function openDetail(detail: DeskDispute = dispute()) {
    el.querySelector<HTMLElement>('tbody tr')!.click();
    await settle();
    const request = httpMock.expectOne(`${API}/operator/disputes/${detail.id}`);
    request.flush({ dispute: detail });
    await settle();
    return request;
  }

  function decideButtons(): HTMLButtonElement[] {
    return Array.from(sheet()?.querySelectorAll<HTMLButtonElement>('[data-outcome]') ?? []);
  }

  afterEach(() => httpMock.verify());

  it('lists the Disputas of every store and both environments when nothing narrows it', async () => {
    const request = await open();

    expect(request.request.params.has('status')).toBe(false);
    expect(request.request.params.has('environment')).toBe(false);
    expect(request.request.params.has('storeId')).toBe(false);

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'store')).toContain('Ateliê Corvo');
    expect(cell(row, 'environment')).toBe('TEST');
    expect(cell(row, 'status')).toBe('Em análise');
    expect(cell(row, 'reason')).toContain('product_not_received');
    expect(cell(row, 'reason')).toContain('Produto não recebido');
    expect(cell(row, 'amount')).toMatch(/100[.,]00/);
    expect(cell(row, 'respondBy')).toMatch(/18\/12\/26/);
  });

  it('filters by status and environment through the URL', async () => {
    await open();

    filterButton('status-filter', 'Em análise').click();
    await settle();
    const byStatus = await flushList();
    expect(byStatus.request.params.get('status')).toBe('UNDER_REVIEW');

    filterButton('environment-filter', 'LIVE').click();
    await settle();
    const byEnvironment = await flushList();
    expect(byEnvironment.request.params.get('status')).toBe('UNDER_REVIEW');
    expect(byEnvironment.request.params.get('environment')).toBe('LIVE');
  });

  it('reads the open ones as OPEN and UNDER_REVIEW together', async () => {
    const request = await open('/operator/disputes?status=active');

    expect(request.request.params.get('status')).toBe('OPEN,UNDER_REVIEW');
  });

  it('narrows to one store from the URL, and says so', async () => {
    const request = await open('/operator/disputes?storeId=store-1');

    expect(request.request.params.get('storeId')).toBe('store-1');
    expect(text(el.querySelector('[data-testid="store-filter"]'))).toContain('Ateliê Corvo');
  });

  it('shows the payment, the raw reason, the deadline and the evidence in the detail', async () => {
    await open();
    await openDetail();

    const detail = text(sheet());
    expect(detail).toContain('pay-1');
    expect(detail).toContain('Visa •••• 4242');
    expect(detail).toContain('pedido-42');
    expect(detail).toContain('product_not_received');
    expect(detail).toMatch(/18\/12\/26/);
    expect(detail).toContain('Entregue com rastreio, assinado pela compradora.');
    expect(detail).toContain('BR123456789');
    expect(detail).toContain('https://loja.example/pedidos/42');
  });

  it('offers no decision for an OPEN Disputa: the merchant still has the deadline', async () => {
    const opened = dispute({ status: 'OPEN', evidence: null });
    await open('/operator/disputes', [opened]);
    await openDetail(opened);

    expect(decideButtons()).toEqual([]);
    expect(text(sheet())).toContain('Sem Evidência');
  });

  it('shows who decided a closed Disputa and why, without the buttons', async () => {
    const closed = dispute({
      status: 'LOST',
      decision: {
        by: 'OPERATOR',
        operatorId: 'operator-7',
        reason: 'Sem prova de entrega.',
        decidedAt: '2026-12-13T10:00:00.000Z',
      },
      closedAt: '2026-12-13T10:00:00.000Z',
    });
    await open('/operator/disputes', [closed]);
    await openDetail(closed);

    expect(decideButtons()).toEqual([]);
    expect(text(sheet())).toContain('Sem prova de entrega.');
    expect(text(sheet())).toContain('Mesa');
  });

  it('asks for the reason before deciding, and sends outcome, environment and reason', async () => {
    await open();
    await openDetail();

    decideButtons()
      .find((button) => button.dataset['outcome'] === 'WON')!
      .click();
    await settle();

    const confirm = sheet()!.querySelector<HTMLButtonElement>('[data-testid="confirm-decision"]')!;
    confirm.click();
    await settle();
    httpMock.expectNone(`${API}/operator/disputes/dispute-1/decision`);

    const textarea = sheet()!.querySelector<HTMLTextAreaElement>('#dispute-reason')!;
    textarea.value = 'Rastreio confirma a entrega.';
    textarea.dispatchEvent(new Event('input'));
    await settle();
    confirm.click();

    const request = httpMock.expectOne(`${API}/operator/disputes/dispute-1/decision`);
    expect(request.request.body).toEqual({
      outcome: 'WON',
      environment: 'TEST',
      reason: 'Rastreio confirma a entrega.',
    });
    request.flush({
      dispute: dispute({
        status: 'WON',
        decision: {
          by: 'OPERATOR',
          operatorId: 'operator-1',
          reason: 'Rastreio confirma a entrega.',
          decidedAt: '2026-12-13T10:00:00.000Z',
        },
      }),
      payment: {},
    });
    await settle();

    // A lista relê: a linha decidida mudou de status.
    await flushList();
    expect(decideButtons()).toEqual([]);
  });
});
