import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import type { AccountBalance, LedgerEntry } from '../../data/money';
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
    nextRelease?: AccountBalance['nextRelease'];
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
      nextRelease: input.nextRelease ?? null,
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

  function note(label: string): string {
    return squash(stat(label).querySelector('.note'));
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

  describe('A receber', () => {
    /** A virada de 30/12 em Brasília: em Manaus ainda é 29/12, 23h. */
    const at = '2026-12-30T03:00:00.000Z';
    const quiet = { available: 0, blocked: 0, heldAmount: 0 };
    const zone = process.env['TZ'];

    /** Só o `Date` é falso: os timers de verdade movem o `open`. */
    function now(instant: string) {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(instant) });
    }

    afterEach(() => {
      vi.useRealTimers();
      if (zone === undefined) delete process.env['TZ'];
      else process.env['TZ'] = zone;
    });

    it('says how much comes and on which day', async () => {
      now('2026-12-28T13:00:00.000Z');
      await open({ ...quiet, nextRelease: { at, amount: 9881 } });

      expect(note('A receber')).toBe('R$ 98,81 em 30/12');
    });

    it('says today when the day has come', async () => {
      now('2026-12-30T03:00:01.000Z');
      await open({ ...quiet, nextRelease: { at, amount: 9881 } });

      expect(note('A receber')).toBe('R$ 98,81 hoje');
    });

    it('says today for an overdue date that only waits for the job', async () => {
      now('2027-01-02T13:00:00.000Z');
      await open({ ...quiet, nextRelease: { at, amount: 9881 } });

      expect(note('A receber')).toBe('R$ 98,81 hoje');
    });

    it('keeps its text with nothing to release', async () => {
      await open({ ...quiet, nextRelease: null });

      expect(note('A receber')).toBe('Confirmado, esperando liberação');
    });

    it('reads the day in Brasilia, in a browser of another zone', async () => {
      process.env['TZ'] = 'America/Manaus';
      expect(new Date(at).getDate()).toBe(29);

      now('2026-12-29T13:00:00.000Z');
      await open({ ...quiet, nextRelease: { at, amount: 9881 } });

      // Lido em Manaus, 30/12 seria 29/12, e portanto "hoje".
      expect(note('A receber')).toBe('R$ 98,81 em 30/12');
    });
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

  /*
   * A API grava todo lançamento sem sinal (`netAmount` positivo, inclusive
   * estorno e saque): a direção vem do tipo. Debito sai do saldo; movimento
   * interno só troca o dinheiro de lugar e não muda o total.
   */
  describe('a direção de cada lançamento da Disputa', () => {
    async function row(overrides: Partial<LedgerEntry>) {
      await open({
        available: -9000,
        blocked: 7500,
        heldAmount: 7500,
        entries: [entry({ referenceType: 'DISPUTE', referenceId: 'dsp-1111-2222', ...overrides })],
      });
      const line = el.querySelector('tbody tr')!;
      const net = line.querySelectorAll('td')[4];
      return {
        net: squash(net),
        sign: net.getAttribute('data-sign'),
        sub: squash(line.querySelector('td.is-flex .mer-cell-sub')),
      };
    }

    it('the Tarifa de Disputa is a debit: red, with a minus', async () => {
      const fee = await row({ type: 'FEE_CHARGED', amount: 1500, netAmount: 1500 });
      expect(fee).toMatchObject({ net: '-R$ 15,00', sign: 'neg' });
    });

    it('a lost Disputa is a debit: red, with a minus', async () => {
      const lost = await row({ type: 'DISPUTE_LOST', amount: 8900, netAmount: 8900 });
      expect(lost).toMatchObject({ net: '-R$ 89,00', sign: 'neg' });
    });

    it('opening only moves money from available to blocked: neutral, with the route', async () => {
      const opened = await row({ type: 'DISPUTE_OPENED', amount: 48900, netAmount: 48900 });
      expect(opened).toEqual({ net: 'R$ 489,00', sign: null, sub: 'Disponível → Bloqueado' });
    });

    it('winning only moves money back from blocked to available: neutral, with the route', async () => {
      const won = await row({ type: 'DISPUTE_WON', amount: 12900, netAmount: 12900 });
      expect(won).toEqual({ net: 'R$ 129,00', sign: null, sub: 'Bloqueado → Disponível' });
    });
  });
});
