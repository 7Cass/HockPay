import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import type { DisputeView, ListDisputesResponse } from '../../data/disputes';
import { ConsoleDisputes } from './disputes';
import { dispute } from './dispute.fixture';

const API = 'http://localhost:3000/api/v1';
function page(disputes: DisputeView[], heldAmount = 0): ListDisputesResponse {
  return {
    disputes,
    total: disputes.length,
    page: 1,
    limit: 20,
    totalPages: 1,
    summary: { heldCount: 0, heldAmount },
  };
}

describe('ConsoleDisputes', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function settle() {
    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  /** Deixa a navegação andar sem esperar a requisição que ela dispara. */
  async function nudge() {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  }

  async function open(url = '/dashboard/disputes') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard/disputes', component: ConsoleDisputes }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ConsoleDisputes);
    el = harness.routeNativeElement as HTMLElement;
  }

  function rows(): string[] {
    return Array.from(el.querySelectorAll('tbody tr')).map(
      (row) => row.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    );
  }

  afterEach(() => http.verify());

  it('lists status, reason and amount translated, the time left to answer, and links each one', async () => {
    await open();

    const request = http.expectOne((req) => req.url === `${API}/disputes`);
    expect(request.request.params.get('status')).toBeNull();
    request.flush(
      page([
        dispute(),
        dispute({
          id: 'dsp-3333',
          status: 'UNDER_REVIEW',
          reason: 'product_not_received',
          amount: 4000,
        }),
        dispute({ id: 'dsp-4444', status: 'WON', reason: 'duplicate', amount: 2500 }),
        dispute({
          id: 'dsp-5555',
          status: 'LOST',
          reason: 'product_unacceptable',
          amount: 1200,
        }),
      ]),
    );
    await settle();

    const [open1, review, won, lost] = rows();
    expect(open1).toContain('Aberta');
    expect(open1).toContain('Fraude');
    expect(open1).toContain('R$ 75,00');
    expect(open1).toContain('3 dias');

    expect(review).toContain('Em análise');
    expect(review).toContain('Produto não recebido');
    expect(review).toContain('R$ 40,00');

    expect(won).toContain('Ganha');
    expect(won).toContain('Cobrança duplicada');
    expect(lost).toContain('Perdida');
    expect(lost).toContain('Produto diferente do anunciado');

    const link = el.querySelector<HTMLAnchorElement>('tbody tr a');
    expect(link?.getAttribute('href')).toBe('/dashboard/disputes/dsp-1111-2222');
  });

  it('filters by status through the URL', async () => {
    await open('/dashboard/disputes?status=OPEN');

    const request = http.expectOne((req) => req.url === `${API}/disputes`);
    expect(request.request.params.get('status')).toBe('OPEN');
    request.flush(page([dispute()]));
    await settle();

    const select = el.querySelector<HTMLSelectElement>('select')!;
    const labels = Array.from(select.options).map((option) => option.textContent?.trim());
    expect(labels).toEqual(['Todos os status', 'Aberta', 'Em análise', 'Ganha', 'Perdida']);

    select.value = 'LOST';
    select.dispatchEvent(new Event('change'));
    await nudge();

    const next = http.expectOne((req) => req.url === `${API}/disputes`);
    expect(next.request.params.get('status')).toBe('LOST');
    next.flush(page([]));
    await settle();

    expect(el.textContent).toContain('Nenhuma Disputa');
  });
});
