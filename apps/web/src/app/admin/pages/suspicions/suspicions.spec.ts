import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { OperatorSuspicion } from '../../services/operator-suspicion.service';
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
    expect(cell(row, 'measure')).toBe('R$ 5.000,00');
    expect(cell(row, 'average')).toBe('R$ 0,00');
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
    expect(cell(row, 'average')).toBe('R$ 2.000,00');
    expect(cell(row, 'threshold')).toBe('R$ 10.000,00');
    expect(cell(row, 'payments')).toBe('2');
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
});
