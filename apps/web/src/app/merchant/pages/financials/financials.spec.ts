import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import type { LedgerEntry } from '../../data/money';
import { ConsoleFinancials } from './financials';

const API = 'http://localhost:3000/api/v1';

function entry(overrides: Partial<LedgerEntry>): LedgerEntry {
  return {
    id: 'txn-1',
    type: 'PAYMENT_RECEIVED',
    amount: 7500,
    fee: 0,
    netAmount: 7500,
    balanceAfter: 0,
    createdAt: '2026-12-10T12:00:00.000Z',
    ...overrides,
  };
}

describe('ConsoleFinancials', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(input: {
    available: number;
    blocked: number;
    heldAmount: number;
    entries?: LedgerEntry[];
  }) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard/financials', component: ConsoleFinancials }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dashboard/financials', ConsoleFinancials);
    el = harness.routeNativeElement as HTMLElement;

    http.expectOne(`${API}/accounts/me`).flush({
      account: {
        id: 'acc-1',
        storeId: 'store-1',
        environment: 'TEST',
        available: input.available,
        pending: 7376,
        blocked: input.blocked,
        currency: 'BRL',
        updatedAt: '2026-12-10T12:00:00.000Z',
      },
    });
    const entries = input.entries ?? [];
    http
      .expectOne((req) => req.url === `${API}/transactions`)
      .flush({
        data: entries,
        meta: { page: 1, limit: 20, total: entries.length, totalPages: 1 },
      });
    const held = http.expectOne((req) => req.url === `${API}/disputes`);
    expect(held.request.params.get('limit')).toBe('1');
    held.flush({
      disputes: [],
      total: 0,
      page: 1,
      limit: 1,
      totalPages: 0,
      summary: { heldCount: input.heldAmount ? 1 : 0, heldAmount: input.heldAmount },
    });

    await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  function stat(label: string): HTMLElement {
    return Array.from(el.querySelectorAll<HTMLElement>('mer-stat')).find(
      (candidate) => candidate.querySelector('.mer-overline')?.textContent?.trim() === label,
    )!;
  }

  function squash(node: Element | null | undefined): string {
    return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  afterEach(() => http.verify());

  it('a negative available shows in red, with the phrase that the next releases cover it first', async () => {
    await open({ available: -9000, blocked: 7500, heldAmount: 7500 });

    const available = stat('Disponível');
    expect(squash(available.querySelector('.value'))).toBe('-R$ 90,00');
    expect(available.getAttribute('data-tone')).toBe('bad');
    expect(squash(available)).toContain('as próximas liberações cobrem primeiro esse valor');
  });

  it('a positive available stays as it was', async () => {
    await open({ available: 12000, blocked: 0, heldAmount: 0 });

    const available = stat('Disponível');
    expect(available.getAttribute('data-tone')).toBeNull();
    expect(squash(available)).toContain('Pronto para sacar');
  });

  it('says how much of blocked is in a Disputa, apart from the withdrawal in flight', async () => {
    await open({ available: -9000, blocked: 12500, heldAmount: 7500 });

    const blocked = squash(stat('Bloqueado'));
    expect(blocked).toContain('R$ 125,00');
    expect(blocked).toContain('R$ 75,00 em Disputa');
    expect(blocked).toContain('R$ 50,00 por saque em voo');
  });

  it('labels the dispute entries, shows the Disputa fee as a fee, and links them to the Disputa', async () => {
    await open({
      available: -9000,
      blocked: 7500,
      heldAmount: 7500,
      entries: [
        entry({
          id: 'txn-4',
          type: 'DISPUTE_LOST',
          referenceType: 'DISPUTE',
          referenceId: 'dsp-1111-2222',
        }),
        entry({
          id: 'txn-3',
          type: 'DISPUTE_WON',
          referenceType: 'DISPUTE',
          referenceId: 'dsp-1111-2222',
        }),
        entry({
          id: 'txn-2',
          type: 'FEE_CHARGED',
          amount: 1500,
          netAmount: 1500,
          referenceType: 'DISPUTE',
          referenceId: 'dsp-1111-2222',
        }),
        entry({
          id: 'txn-1',
          type: 'DISPUTE_OPENED',
          referenceType: 'DISPUTE',
          referenceId: 'dsp-1111-2222',
        }),
      ],
    });

    const rows = Array.from(el.querySelectorAll('tbody tr')).map((row) =>
      squash(row.querySelector('.mer-cell-main:not(.mer-num)')),
    );
    expect(rows).toEqual([
      'Disputa perdida',
      'Disputa ganha',
      'Tarifa de Disputa',
      'Disputa aberta',
    ]);

    const links = el.querySelectorAll('tbody a[href="/dashboard/disputes/dsp-1111-2222"]');
    expect(links.length).toBe(4);

    const types = Array.from(el.querySelectorAll<HTMLOptionElement>('select option')).map(
      (option) => option.textContent?.trim(),
    );
    expect(types).toEqual(
      expect.arrayContaining(['Disputa aberta', 'Disputa ganha', 'Disputa perdida']),
    );
  });
});
