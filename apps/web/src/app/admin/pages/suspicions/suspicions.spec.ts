import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { OperatorSuspicion } from '../../domain/suspicion';
import { OperatorSuspicionsPage } from './suspicions';

const API = 'http://localhost:3000/api/v1';

function suspicion(overrides: Partial<OperatorSuspicion> = {}): OperatorSuspicion {
  return {
    id: 'suspicion-1',
    storeId: 'store-1',
    type: 'VOLUME',
    status: 'OPEN',
    evidence: {
      measure: 500000,
      storeAverage: 0,
      floor: 500000,
      threshold: 500000,
      reference: 'FLOOR',
      windowStart: '2026-12-06T14:00:00.000Z',
      windowEnd: '2026-12-06T15:00:00.000Z',
      paymentIds: ['pay-a1', 'pay-a2', 'pay-a3', 'pay-a4', 'pay-a5'],
      sampleSize: null,
    },
    reason: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: '2026-12-06T15:00:00.000Z',
    store: { id: 'store-1', name: 'Ateliê Corvo', slug: 'atelie-corvo' },
    ...overrides,
  };
}

describe('OperatorSuspicionsPage', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(
    url = '/operator/suspicions',
    data: OperatorSuspicion[] = [suspicion()],
    total = data.length,
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'operator/suspicions', component: OperatorSuspicionsPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, OperatorSuspicionsPage);

    const request = httpMock.expectOne((req) => req.url === `${API}/operator/suspicions`);
    request.flush({
      data,
      total,
      limit: 50,
      offset: Number(request.request.params.get('offset') ?? 0),
    });

    el = harness.routeNativeElement as HTMLElement;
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

  /** O painel do veredito vive num <dialog>, fora da tabela, como na Fila. */
  function sheet() {
    return el.querySelector('adm-sheet');
  }

  function confirmButton() {
    return sheet()!.querySelector<HTMLButtonElement>(
      '.sheet-foot [data-variant="primary"], .sheet-foot [data-variant="danger"]',
    )!;
  }

  function actions(row: Element) {
    return Array.from(row.querySelectorAll<HTMLButtonElement>('[data-col="actions"] button'));
  }

  async function decide(label: string, reason: string) {
    actions(el.querySelector('tbody tr')!)
      .find((button) => button.textContent?.trim() === label)!
      .click();
    await settle();

    const textarea = sheet()!.querySelector<HTMLTextAreaElement>('#suspicion-reason')!;
    textarea.value = reason;
    textarea.dispatchEvent(new Event('input'));
    await settle();

    confirmButton().click();
    return httpMock.expectOne(`${API}/operator/suspicions/suspicion-1/decision`);
  }

  afterEach(() => httpMock.verify());

  it('reads the open Suspicions without an environment', async () => {
    const request = await open();

    expect(request.request.params.has('environment')).toBe(false);
    expect(request.request.params.get('limit')).toBe('50');
  });

  it('shows the store, the window and the evidence the engine froze', async () => {
    await open();

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'store')).toContain('Ateliê Corvo');
    expect(cell(row, 'store')).toContain('atelie-corvo');
    expect(cell(row, 'type')).toBe('Volume');
    expect(cell(row, 'measure')).toBe('R$ 5.000,00');
    expect(cell(row, 'average')).toBe('R$ 0,00 por hora');
    expect(cell(row, 'floor')).toBe('R$ 5.000,00');
    expect(cell(row, 'threshold')).toBe('R$ 5.000,00');
    expect(cell(row, 'reference')).toBe('Piso');
    expect(cell(row, 'payments')).toBe('5');
    expect(cell(row, 'window')).toMatch(/\d{2}:\d{2}\s*–\s*\d{2}:\d{2}/);
    expect(cell(row, 'raised')).toMatch(/06\/12\/26/);
  });

  it('names the store average when it is the reference that won', async () => {
    await open('/operator/suspicions', [
      suspicion({
        evidence: {
          ...suspicion().evidence,
          measure: 1000000,
          storeAverage: 200000,
          threshold: 1000000,
          reference: 'STORE_AVERAGE',
          paymentIds: ['pay-b1', 'pay-b2'],
        },
      }),
    ]);

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'reference')).toBe('Média da loja');
    expect(cell(row, 'average')).toBe('R$ 2.000,00 por hora');
    expect(cell(row, 'threshold')).toBe('R$ 10.000,00');
    expect(cell(row, 'payments')).toBe('2');
  });

  it('shows an atypical amount by name, with the average ticket per payment', async () => {
    await open('/operator/suspicions', [
      suspicion({
        type: 'ATYPICAL_AMOUNT',
        evidence: {
          ...suspicion().evidence,
          measure: 800000,
          storeAverage: 8000,
          floor: 300000,
          threshold: 300000,
          reference: 'FLOOR',
          paymentIds: ['pay-c1'],
        },
      }),
    ]);

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'type')).toBe('Valor atípico');
    expect(cell(row, 'measure')).toBe('R$ 8.000,00');
    expect(cell(row, 'average')).toBe('R$ 80,00 por pagamento');
    expect(cell(row, 'floor')).toBe('R$ 3.000,00');
    expect(cell(row, 'threshold')).toBe('R$ 3.000,00');
    expect(cell(row, 'reference')).toBe('Piso');
    expect(cell(row, 'payments')).toBe('1');
  });

  it('shows rapid payments by name, in payments, with the average per 10 min to two places', async () => {
    const paymentIds = Array.from({ length: 20 }, (_, index) => `pay-r${index + 1}`);
    await open('/operator/suspicions', [
      suspicion({
        type: 'RAPID_PAYMENTS',
        evidence: {
          ...suspicion().evidence,
          // Hundredths of a payment: 2000 is 20 payments, 69 is 0,69.
          measure: 2000,
          storeAverage: 69,
          floor: 2000,
          threshold: 2000,
          reference: 'FLOOR',
          paymentIds,
        },
      }),
    ]);

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'type')).toBe('Transações rápidas');
    expect(cell(row, 'measure')).toBe('20 pagamentos');
    expect(cell(row, 'average')).toBe('0,69 por 10 min');
    expect(cell(row, 'floor')).toBe('20 pagamentos');
    expect(cell(row, 'threshold')).toBe('20 pagamentos');
    expect(cell(row, 'reference')).toBe('Piso');
    expect(cell(row, 'payments')).toBe('20');
  });

  it('shows a decline rate in percent, with the Recusas and the attempts beside the measure', async () => {
    await open('/operator/suspicions', [
      suspicion({
        type: 'DECLINE_RATE',
        evidence: {
          ...suspicion().evidence,
          // Basis points: 7000 is 70%, 5000 is 50%. 7 Recusas in 10 attempts.
          measure: 7000,
          storeAverage: 0,
          floor: 5000,
          threshold: 5000,
          reference: 'FLOOR',
          sampleSize: 10,
          paymentIds: Array.from({ length: 7 }, (_, index) => `pay-d${index + 1}`),
        },
      }),
    ]);

    const row = el.querySelector('tbody tr')!;
    expect(cell(row, 'type')).toBe('Taxa de Recusa');
    expect(cell(row, 'measure')).toBe('70% (7 de 10 tentativas)');
    expect(cell(row, 'average')).toBe('0% em 30 dias');
    expect(cell(row, 'floor')).toBe('50%');
    expect(cell(row, 'threshold')).toBe('50%');
    expect(cell(row, 'reference')).toBe('Piso');
    expect(cell(row, 'payments')).toBe('7');
  });

  it('confirms a decline rate by the same panel, with the reason', async () => {
    await open('/operator/suspicions', [
      suspicion({
        type: 'DECLINE_RATE',
        evidence: { ...suspicion().evidence, measure: 7000, sampleSize: 10 },
      }),
    ]);

    const request = await decide('Confirmar', 'Teste de cartão.');
    expect(request.request.body).toEqual({ verdict: 'confirmed', reason: 'Teste de cartão.' });

    request.flush({ suspicion: { ...suspicion({ type: 'DECLINE_RATE' }), status: 'CONFIRMED' } });
    await settle();

    expect(el.querySelector('adm-page-state')?.textContent).toContain('Nenhuma Suspeita aberta');
  });

  /** 3 Disputas over 10 approved cards, in a window of 30 days. */
  function disputeRate(evidence: Partial<OperatorSuspicion['evidence']> = {}): OperatorSuspicion {
    return suspicion({
      type: 'DISPUTE_RATE',
      evidence: {
        ...suspicion().evidence,
        // Basis points: 3000 is 30%, 150 is 1,5%.
        measure: 3000,
        storeAverage: 325,
        floor: 150,
        threshold: 150,
        reference: 'FLOOR',
        windowStart: '2026-11-06T15:00:00.000Z',
        windowEnd: '2026-12-06T15:00:00.000Z',
        sampleSize: 10,
        paymentIds: ['pay-p1', 'pay-p2', 'pay-p3'],
        ...evidence,
      },
    });
  }

  it('shows a dispute rate in percent, with its numbers, and its window in dates', async () => {
    await open('/operator/suspicions', [disputeRate(), suspicion({ id: 'suspicion-volume' })]);

    const [dispute, volume] = Array.from(el.querySelectorAll('tbody tr'));
    expect(cell(dispute, 'type')).toBe('Índice de Disputa');
    expect(cell(dispute, 'measure')).toBe('30% (3 Disputas para 10 cartões aprovados em 30 dias)');
    expect(cell(dispute, 'average')).toBe('3,25% em 30 dias');
    expect(cell(dispute, 'floor')).toBe('1,5%');
    expect(cell(dispute, 'threshold')).toBe('1,5%');
    expect(cell(dispute, 'reference')).toBe('Piso');
    expect(cell(dispute, 'payments')).toBe('3');
    expect(cell(dispute, 'window')).toBe('06/11/26 – 06/12/26');
    // The other types keep the hours.
    expect(cell(volume, 'window')).toMatch(/^\d{2}:\d{2} – \d{2}:\d{2}$/);
  });

  it('reads a dispute rate with no approved card, and with a single one', async () => {
    await open('/operator/suspicions', [
      disputeRate({ measure: 10000, sampleSize: 0 }),
      { ...disputeRate({ measure: 10000, sampleSize: 1 }), id: 'suspicion-single' },
    ]);

    const [none, single] = Array.from(el.querySelectorAll('tbody tr'));
    expect(cell(none, 'measure')).toBe('100% (3 Disputas para 0 cartões aprovados em 30 dias)');
    expect(cell(single, 'measure')).toBe('100% (3 Disputas para 1 cartão aprovado em 30 dias)');
  });

  it('keeps the hours in a window of exactly one day, and goes to dates past it', async () => {
    const day = { windowStart: '2026-12-05T15:00:00.000Z', windowEnd: '2026-12-06T15:00:00.000Z' };
    await open('/operator/suspicions', [
      disputeRate(day),
      {
        ...disputeRate({ ...day, windowStart: '2026-12-05T14:59:59.999Z' }),
        id: 'suspicion-longer',
      },
    ]);

    const [oneDay, longer] = Array.from(el.querySelectorAll('tbody tr'));
    expect(cell(oneDay, 'window')).toMatch(/^\d{2}:\d{2} – \d{2}:\d{2}$/);
    expect(cell(longer, 'window')).toBe('05/12/26 – 06/12/26');
  });

  it('shows a type it does not know by its code, with the bare numbers, and keeps the list', async () => {
    await open('/operator/suspicions', [
      suspicion({
        id: 'suspicion-unknown',
        // A type the API learned before this screen did.
        type: 'FAILURE_RATE' as unknown as OperatorSuspicion['type'],
        evidence: {
          ...suspicion().evidence,
          measure: 2500,
          storeAverage: 1200,
          floor: 2000,
          threshold: 2500,
        },
      }),
      suspicion({ id: 'suspicion-volume' }),
    ]);

    const [unknown, volume] = Array.from(el.querySelectorAll('tbody tr'));
    expect(cell(unknown, 'type')).toBe('FAILURE_RATE');
    expect(cell(unknown, 'measure')).toBe('2500');
    expect(cell(unknown, 'average')).toBe('1200');
    expect(cell(unknown, 'floor')).toBe('2000');
    expect(cell(unknown, 'threshold')).toBe('2500');
    expect(cell(unknown, 'store')).toContain('Ateliê Corvo');
    expect(cell(volume, 'type')).toBe('Volume');
    expect(cell(volume, 'measure')).toBe('R$ 5.000,00');
  });

  it('names the columns for any type, with the type beside them', async () => {
    await open();

    const headers = Array.from(el.querySelectorAll('thead th')).map((th) => th.textContent?.trim());
    expect(headers).toEqual(
      expect.arrayContaining([
        'Tipo',
        'Medida',
        'Média da loja',
        'Piso',
        'Limiar',
        'Referência',
        'Pagamentos',
      ]),
    );
    expect(headers).not.toContain('Média/h da loja');
  });

  it('leads from each Suspicion to the store detail, the door that records the investigation', async () => {
    await open();

    const link = el.querySelector<HTMLAnchorElement>('tbody tr [data-col="store"] a')!;
    expect(link.textContent?.trim()).toBe('investigar');
    expect(link.getAttribute('href')).toBe('/operator/stores/store-1');
  });

  it('counts the payments of the evidence and never lists them', async () => {
    await open();

    expect(el.textContent).not.toContain('pay-a1');
  });

  it('says so when nothing is open', async () => {
    await open('/operator/suspicions', [], 0);

    expect(el.querySelector('adm-page-state')?.textContent).toContain('Nenhuma Suspeita aberta');
  });

  it('says how many are open and which page this is', async () => {
    await open(
      '/operator/suspicions?offset=50',
      Array.from({ length: 50 }, (_, i) => suspicion({ id: `s${i}` })),
      120,
    );

    expect(el.querySelector('adm-pagination .count')?.textContent?.trim()).toBe(
      '51–100 de 120 · página 2 de 3',
    );
  });

  it('walks by offset until the total runs out', async () => {
    await open(
      '/operator/suspicions',
      Array.from({ length: 50 }, (_, i) => suspicion({ id: `s${i}` })),
      51,
    );

    const [previous, next] = Array.from(
      el.querySelectorAll<HTMLButtonElement>('adm-pagination button'),
    );
    expect(previous.disabled).toBe(true);

    next.click();
    await settle();

    const request = httpMock.expectOne((req) => req.url === `${API}/operator/suspicions`);
    expect(request.request.params.get('offset')).toBe('50');
    request.flush({ data: [suspicion()], total: 51, limit: 50, offset: 50 });
    await settle();

    expect(el.querySelectorAll<HTMLButtonElement>('adm-pagination button')[1].disabled).toBe(true);
  });

  it('offers to confirm or dismiss each open Suspicion', async () => {
    await open();

    expect(actions(el.querySelector('tbody tr')!).map((b) => b.textContent?.trim())).toEqual([
      'Confirmar',
      'Descartar',
    ]);
  });

  it('refuses to send a verdict without a reason', async () => {
    await open();

    actions(el.querySelector('tbody tr')!)[0].click();
    await settle();

    expect(sheet()!.querySelector('#suspicion-reason')).toBeTruthy();

    confirmButton().click();
    await settle();

    httpMock.expectNone((req) => req.url.includes('/decision'));
  });

  it('confirms with the reason, and the resolved Suspicion leaves the list', async () => {
    await open('/operator/suspicions', [suspicion(), suspicion({ id: 'suspicion-2' })]);

    const request = await decide('Confirmar', 'Pico sem histórico.');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ verdict: 'confirmed', reason: 'Pico sem histórico.' });

    request.flush({ suspicion: { ...suspicion(), status: 'CONFIRMED' } });
    await settle();

    expect(el.querySelector('adm-sheet')).toBeNull();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(el.querySelector('adm-pagination .count')?.textContent?.trim()).toBe(
      '1–1 de 1 · página 1 de 1',
    );
  });

  it('dismisses with the reason', async () => {
    await open();

    const request = await decide('Descartar', 'Campanha combinada com a mesa.');
    expect(request.request.body).toEqual({
      verdict: 'dismissed',
      reason: 'Campanha combinada com a mesa.',
    });

    request.flush({ suspicion: { ...suspicion(), status: 'DISMISSED' } });
    await settle();

    expect(el.querySelector('adm-page-state')?.textContent).toContain('Nenhuma Suspeita aberta');
  });

  it('reloads the list when another operator decided first', async () => {
    await open();

    const request = await decide('Confirmar', 'Pico sem histórico.');
    request.flush(
      { error: { code: 'INVALID_SUSPICION_TRANSITION', message: 'already resolved' } },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();

    const reload = httpMock.expectOne((req) => req.url === `${API}/operator/suspicions`);
    reload.flush({ data: [], total: 0, limit: 50, offset: 0 });
    await settle();

    expect(el.querySelector('adm-sheet')).toBeNull();
    expect(el.querySelector('adm-page-state')?.textContent).toContain('Nenhuma Suspeita aberta');
  });
});
