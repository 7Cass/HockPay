import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AdminStore } from '../../services/operator-store.service';
import type { StoreSuspicion } from '../../domain/suspicion';
import { OperatorStoreDetail } from './store-detail';

const API = 'http://localhost:3000/api/v1';

const TERMS: AdminStore['commercialTerms'] = {
  PIX: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
  CREDIT_CARD: { feePercent: 3.5, feeFixed: 25, releaseDays: 60 },
};

function store(overrides: Partial<AdminStore> = {}): AdminStore {
  return {
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Ateliê Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus: 'APPROVED',
    liveStatusReason: 'Documentos conferem.',
    liveStatusChangedAt: '2026-09-01T12:00:00.000Z',
    commercialTerms: TERMS,
    createdAt: '2026-08-01T12:00:00.000Z',
    updatedAt: '2026-09-01T12:00:00.000Z',
    ...overrides,
  };
}

function suspicion(overrides: Partial<StoreSuspicion> = {}): StoreSuspicion {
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
    ...overrides,
  };
}

describe('OperatorStoreDetail', () => {
  let httpMock: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(
    overrides: Partial<AdminStore> = {},
    suspicions: StoreSuspicion[] = [],
    total = suspicions.length,
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'operator/stores/:id', component: OperatorStoreDetail }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    httpMock = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/operator/stores/store-1', OperatorStoreDetail);

    const request = httpMock.expectOne(`${API}/operator/stores/store-1`);
    request.flush({ store: store(overrides) });

    el = harness.routeNativeElement as HTMLElement;
    await settle();

    // As Suspeitas da loja e a investigação montam junto com a loja.
    flushSuspicions(suspicions, total);
    httpMock
      .expectOne((req) => req.url === `${API}/operator/stores/store-1/payments`)
      .flush({ payments: [], total: 0, page: 1, limit: 20, totalPages: 1 });
    await settle();

    return request;
  }

  function flushSuspicions(data: StoreSuspicion[], total: number) {
    const request = httpMock.expectOne(
      (req) => req.url === `${API}/operator/stores/store-1/suspicions`,
    );
    request.flush({
      data,
      total,
      limit: 10,
      offset: Number(request.request.params.get('offset') ?? 0),
    });
    return request;
  }

  function suspicionRows(): Element[] {
    return Array.from(el.querySelectorAll('[data-testid="store-suspicions"] tbody tr'));
  }

  function cell(row: Element, name: string): string {
    return (
      row.querySelector(`[data-col="${name}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    );
  }

  async function settle() {
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function field(id: string): HTMLInputElement {
    return el.querySelector<HTMLInputElement>(`#${id}`)!;
  }

  async function type(id: string, value: string) {
    const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  function saveButton(): HTMLButtonElement {
    return el.querySelector<HTMLButtonElement>('.terms-actions [data-variant="primary"]')!;
  }

  afterEach(() => httpMock.verify());

  it('opens the store through the route that records the investigation', async () => {
    const request = await open();

    expect(request.request.method).toBe('GET');
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Ateliê Corvo');
    expect(el.querySelector('[pageStatus]')?.textContent?.trim()).toBe('Aprovada');
  });

  it('starts the form on the condition the store has today', async () => {
    await open();

    expect(field('fee-percent-PIX').value).toBe('1.5');
    expect(field('fee-fixed-PIX').value).toBe('15');
    expect(field('release-days-PIX').value).toBe('30');
    expect(field('fee-percent-CREDIT_CARD').value).toBe('3.5');
    expect(field('fee-fixed-CREDIT_CARD').value).toBe('25');
    expect(field('release-days-CREDIT_CARD').value).toBe('60');
    expect(saveButton().disabled).toBe(true);
  });

  it('names the method of every field, in one group per method', async () => {
    await open();

    const groups = Array.from(el.querySelectorAll('.terms fieldset'));
    expect(groups.map((group) => group.querySelector('legend')?.textContent?.trim())).toEqual([
      'Pix',
      'Cartão de crédito',
    ]);
    for (const input of el.querySelectorAll<HTMLInputElement>('.terms fieldset input')) {
      expect(input.labels).toHaveLength(1);
    }
    expect(el.querySelectorAll('.terms textarea')).toHaveLength(1);
  });

  it('shows the before and the after only once something actually changed', async () => {
    await open();

    expect(el.querySelector('[data-testid="terms-diff"]')).toBeNull();

    await type('fee-percent-PIX', '2.9');

    const rows = Array.from(el.querySelectorAll('[data-testid="terms-diff"] tbody tr'));
    expect(rows.map((row) => row.classList.contains('is-changed'))).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(rows.map((row) => row.querySelector('td')?.textContent?.trim())).toEqual([
      'Pix · Taxa variável',
      'Pix · Taxa fixa',
      'Pix · Prazo de liberação',
      'Cartão de crédito · Taxa variável',
      'Cartão de crédito · Taxa fixa',
      'Cartão de crédito · Prazo de liberação',
    ]);
    const [before, after] = Array.from(rows[0].querySelectorAll('td.adm-col-num')).map((td) =>
      td.textContent.trim(),
    );
    expect([before, after]).toEqual(['1.5%', '2.9%']);
  });

  it('will not send a change without a reason', async () => {
    await open();
    await type('fee-percent-PIX', '2.9');

    expect(saveButton().disabled).toBe(true);

    await type('terms-reason', 'Renegociação anual.');

    expect(saveButton().disabled).toBe(false);
  });

  it('refuses a value outside the range the entity accepts, before asking the API', async () => {
    await open();
    await type('terms-reason', 'Renegociação anual.');

    await type('fee-percent-PIX', '150');
    expect(el.querySelector('.adm-field-error')?.textContent).toContain('fora da faixa');
    expect(saveButton().disabled).toBe(true);

    await type('fee-percent-PIX', '2.9');
    await type('release-days-PIX', '2.5');
    expect(saveButton().disabled).toBe(true);

    httpMock.expectNone(`${API}/operator/stores/store-1/commercial-terms`);
  });

  it('blocks on the card line alone, and points at the field that is wrong', async () => {
    await open();
    await type('terms-reason', 'Renegociação anual.');
    await type('fee-percent-PIX', '1.19');
    await type('release-days-CREDIT_CARD', '91');

    expect(saveButton().disabled).toBe(true);
    expect(field('release-days-CREDIT_CARD').getAttribute('aria-invalid')).toBe('true');
    expect(field('release-days-PIX').getAttribute('aria-invalid')).toBe('false');
    expect(el.querySelectorAll('.adm-field-error')).toHaveLength(1);

    // Um campo vazio na outra linha não apaga o aviso.
    await type('fee-percent-PIX', '');
    expect(el.querySelectorAll('.adm-field-error')).toHaveLength(1);

    httpMock.expectNone(`${API}/operator/stores/store-1/commercial-terms`);
  });

  it('will not send with a field left empty in any line', async () => {
    await open();
    await type('terms-reason', 'Renegociação anual.');
    await type('fee-percent-PIX', '1.19');
    await type('fee-fixed-CREDIT_CARD', '');

    expect(saveButton().disabled).toBe(true);
    expect(el.querySelector('[data-testid="terms-diff"]')).toBeNull();
  });

  it('sends the whole condition with the reason, also when only one line changed', async () => {
    await open();

    await type('fee-percent-PIX', '2.9');
    await type('fee-fixed-PIX', '39');
    await type('terms-reason', 'Renegociação anual.');

    saveButton().click();

    const request = httpMock.expectOne(`${API}/operator/stores/store-1/commercial-terms`);
    expect(request.request.body).toEqual({
      commercialTerms: {
        PIX: { feePercent: 2.9, feeFixed: 39, releaseDays: 30 },
        CREDIT_CARD: TERMS.CREDIT_CARD,
      },
      reason: 'Renegociação anual.',
    });

    request.flush({
      store: store({
        commercialTerms: { ...TERMS, PIX: { feePercent: 2.9, feeFixed: 39, releaseDays: 30 } },
      }),
    });
    await settle();

    expect(el.querySelector('[data-testid="terms-diff"]')).toBeNull();
    expect(field('fee-percent-PIX').value).toBe('2.9');
    expect(el.querySelector<HTMLTextAreaElement>('#terms-reason')!.value).toBe('');
  });

  it('says the change reaches only new payments, also when it shortens the term', async () => {
    await open();
    await type('release-days-PIX', '2');

    const terms = el.querySelector('.terms')!.textContent.replace(/\s+/g, ' ');
    expect(terms).toContain('A mudança vale só para pagamentos novos');
    expect(terms).toContain('Prazo de liberação');
    expect(terms).not.toMatch(/antecipa|liquida/i);
  });

  it('puts the form back where it was when the change is discarded', async () => {
    await open();

    await type('fee-percent-PIX', '9');
    await type('fee-percent-CREDIT_CARD', '9');
    await type('terms-reason', 'Testando.');

    el.querySelector<HTMLButtonElement>('.terms-actions [data-variant="quiet"]')!.click();
    await settle();

    expect(field('fee-percent-PIX').value).toBe('1.5');
    expect(field('fee-percent-CREDIT_CARD').value).toBe('3.5');
    expect(el.querySelector<HTMLTextAreaElement>('#terms-reason')!.value).toBe('');
    expect(el.querySelector('[data-testid="terms-diff"]')).toBeNull();
  });

  describe("the store's Suspicions", () => {
    it('reads them without an environment, and shows the evidence the engine froze', async () => {
      await open({}, [suspicion()]);

      const [row] = suspicionRows();
      expect(cell(row, 'status')).toBe('Aberta');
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

    it('shows every type of the store with its name and its unit', async () => {
      await open({}, [
        suspicion({
          id: 's-atypical',
          type: 'ATYPICAL_AMOUNT',
          evidence: {
            ...suspicion().evidence,
            measure: 300000,
            storeAverage: 12345,
            floor: 300000,
            threshold: 300000,
            paymentIds: ['pay-b1'],
          },
        }),
        suspicion({ id: 's-volume' }),
      ]);

      const [atypical, volume] = suspicionRows();
      expect(cell(atypical, 'type')).toBe('Valor atípico');
      expect(cell(atypical, 'measure')).toBe('R$ 3.000,00');
      expect(cell(atypical, 'average')).toBe('R$ 123,45 por pagamento');
      expect(cell(atypical, 'threshold')).toBe('R$ 3.000,00');
      expect(cell(atypical, 'payments')).toBe('1');
      expect(cell(volume, 'type')).toBe('Volume');
      expect(cell(volume, 'average')).toBe('R$ 0,00 por hora');
    });

    it('shows rapid payments in payments, with a threshold above the floor to the hundredth', async () => {
      await open({}, [
        suspicion({
          id: 's-rapid',
          type: 'RAPID_PAYMENTS',
          evidence: {
            ...suspicion().evidence,
            // 31 created against 5 x 6,0002 per 10 min: the threshold is 30,01.
            measure: 3100,
            storeAverage: 600,
            floor: 2000,
            threshold: 3001,
            reference: 'STORE_AVERAGE',
            paymentIds: Array.from({ length: 31 }, (_, index) => `pay-r${index + 1}`),
          },
        }),
      ]);

      const [rapid] = suspicionRows();
      expect(cell(rapid, 'type')).toBe('Transações rápidas');
      expect(cell(rapid, 'measure')).toBe('31 pagamentos');
      expect(cell(rapid, 'average')).toBe('6,00 por 10 min');
      expect(cell(rapid, 'floor')).toBe('20 pagamentos');
      expect(cell(rapid, 'threshold')).toBe('30,01 pagamentos');
      expect(cell(rapid, 'reference')).toBe('Média da loja');
      expect(cell(rapid, 'payments')).toBe('31');
    });

    it('shows a decline rate in percent, with the store rate and a threshold to the hundredth', async () => {
      await open({}, [
        suspicion({
          id: 's-decline',
          type: 'DECLINE_RATE',
          evidence: {
            ...suspicion().evidence,
            // 9 of 12 against 2 x 33,33% of the history: the threshold is 66,67%.
            measure: 7500,
            storeAverage: 3333,
            floor: 5000,
            threshold: 6667,
            reference: 'STORE_AVERAGE',
            sampleSize: 12,
            paymentIds: Array.from({ length: 9 }, (_, index) => `pay-d${index + 1}`),
          },
        }),
      ]);

      const [decline] = suspicionRows();
      expect(cell(decline, 'type')).toBe('Taxa de Recusa');
      expect(cell(decline, 'measure')).toBe('75% (9 de 12 tentativas)');
      expect(cell(decline, 'average')).toBe('33,33% em 30 dias');
      expect(cell(decline, 'floor')).toBe('50%');
      expect(cell(decline, 'threshold')).toBe('66,67%');
      expect(cell(decline, 'reference')).toBe('Média da loja');
      expect(cell(decline, 'payments')).toBe('9');
    });

    it('shows a dispute rate in percent, with its numbers, and its window in dates', async () => {
      await open({}, [
        suspicion({
          id: 's-dispute',
          type: 'DISPUTE_RATE',
          evidence: {
            ...suspicion().evidence,
            // The store average is above the floor, and the floor still rules.
            measure: 3000,
            storeAverage: 325,
            floor: 150,
            threshold: 150,
            reference: 'FLOOR',
            windowStart: '2026-11-06T15:00:00.000Z',
            windowEnd: '2026-12-06T15:00:00.000Z',
            sampleSize: 10,
            paymentIds: ['pay-p1', 'pay-p2', 'pay-p3'],
          },
        }),
        suspicion({ id: 's-volume' }),
      ]);

      const [dispute, volume] = suspicionRows();
      expect(cell(dispute, 'type')).toBe('Índice de Disputa');
      expect(cell(dispute, 'measure')).toBe(
        '30% (3 Disputas para 10 cartões aprovados em 30 dias)',
      );
      expect(cell(dispute, 'average')).toBe('3,25% em 30 dias');
      expect(cell(dispute, 'floor')).toBe('1,5%');
      expect(cell(dispute, 'threshold')).toBe('1,5%');
      expect(cell(dispute, 'reference')).toBe('Piso');
      expect(cell(dispute, 'window')).toBe('06/11/26 – 06/12/26');
      expect(cell(volume, 'window')).toMatch(/^\d{2}:\d{2} – \d{2}:\d{2}$/);
    });

    it('shows a type it does not know by its code, with the bare numbers, and keeps the table', async () => {
      await open({}, [
        suspicion({
          id: 's-unknown',
          // A type the API learned before this screen did.
          type: 'FAILURE_RATE' as unknown as StoreSuspicion['type'],
          evidence: {
            ...suspicion().evidence,
            measure: 2500,
            storeAverage: 1200,
            floor: 2000,
            threshold: 2500,
          },
        }),
        suspicion({ id: 's-volume' }),
      ]);

      const [unknown, volume] = suspicionRows();
      expect(cell(unknown, 'type')).toBe('FAILURE_RATE');
      expect(cell(unknown, 'measure')).toBe('2500');
      expect(cell(unknown, 'average')).toBe('1200');
      expect(cell(unknown, 'floor')).toBe('2000');
      expect(cell(unknown, 'threshold')).toBe('2500');
      expect(cell(volume, 'type')).toBe('Volume');
    });

    it('names the columns for any type, with the type beside them', async () => {
      await open({}, [suspicion()]);

      const headers = Array.from(
        el.querySelectorAll('[data-testid="store-suspicions"] thead th'),
      ).map((th) => th.textContent?.trim());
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

    it('keeps the order the API gives, newest first, open and resolved together', async () => {
      await open({}, [
        suspicion({ id: 's-new' }),
        suspicion({
          id: 's-old',
          status: 'DISMISSED',
          reason: 'Black Friday, pico esperado.',
          resolvedBy: 'operator-7',
          resolvedAt: '2026-12-01T16:00:00.000Z',
          createdAt: '2026-12-01T15:00:00.000Z',
        }),
      ]);

      expect(suspicionRows().map((row) => cell(row, 'status'))).toEqual(['Aberta', 'Descartada']);
    });

    it('shows the verdict, the reason, the operator and the date of a resolved one', async () => {
      await open({}, [
        suspicion({
          status: 'CONFIRMED',
          reason: 'Pico sem lastro no histórico.',
          resolvedBy: 'operator-7',
          resolvedAt: '2026-12-06T18:30:00.000Z',
        }),
      ]);

      const [row] = suspicionRows();
      expect(cell(row, 'status')).toBe('Confirmada');
      const decision = cell(row, 'decision');
      expect(decision).toContain('Pico sem lastro no histórico.');
      expect(decision).toContain('operator-7');
      expect(decision).toMatch(/06\/12\/26/);
    });

    it('says an open one still waits for a decision', async () => {
      await open({}, [suspicion()]);

      expect(cell(suspicionRows()[0], 'decision')).toBe('aguarda decisão');
    });

    it('counts the payments of the evidence and never lists them', async () => {
      await open({}, [suspicion()]);

      expect(el.textContent).not.toContain('pay-a1');
    });

    it('says so when the store has none', async () => {
      await open();

      expect(suspicionRows()).toHaveLength(0);
      expect(el.querySelector('[data-testid="store-suspicions"]')?.textContent).toContain(
        'Nenhuma Suspeita',
      );
    });

    it('walks the pages by offset, with the total beside the page', async () => {
      await open(
        {},
        Array.from({ length: 10 }, (_, i) => suspicion({ id: `s${i}` })),
        11,
      );

      const pagination = el.querySelector('[data-testid="store-suspicions"] adm-pagination')!;
      expect(pagination.querySelector('.count')?.textContent?.trim()).toBe(
        '1–10 de 11 · página 1 de 2',
      );

      pagination.querySelectorAll<HTMLButtonElement>('button')[1].click();
      await settle();

      const request = flushSuspicions([suspicion({ id: 's10' })], 11);
      expect(request.request.params.get('offset')).toBe('10');
      expect(request.request.params.has('environment')).toBe(false);
      await settle();

      expect(suspicionRows()).toHaveLength(1);
    });
  });
});
