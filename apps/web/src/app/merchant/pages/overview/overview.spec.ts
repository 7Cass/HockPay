import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { EMPTY_OVERVIEW, type Overview } from '../../data/overview';
import { ConsoleOverview } from './overview';

const API = 'http://localhost:3000/api/v1';

describe('ConsoleOverview', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(nextRelease: Overview['balance']['nextRelease']) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'dashboard', component: ConsoleOverview }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dashboard', ConsoleOverview);
    el = harness.routeNativeElement as HTMLElement;

    http
      .expectOne((req) => req.url === `${API}/dashboard/overview`)
      .flush({
        ...EMPTY_OVERVIEW,
        balance: { ...EMPTY_OVERVIEW.balance, pending: 20000, nextRelease },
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

  describe('A receber', () => {
    /** A virada de 30/12 em Brasília: em Manaus ainda é 29/12, 23h. */
    const at = '2026-12-30T03:00:00.000Z';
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
      await open({ at, amount: 9881 });

      expect(note('A receber')).toBe('R$ 98,81 em 30/12');
    });

    it('says today when the day has come', async () => {
      now('2026-12-30T03:00:01.000Z');
      await open({ at, amount: 9881 });

      expect(note('A receber')).toBe('R$ 98,81 hoje');
    });

    it('says today for an overdue date that only waits for the job', async () => {
      now('2027-01-02T13:00:00.000Z');
      await open({ at, amount: 9881 });

      expect(note('A receber')).toBe('R$ 98,81 hoje');
    });

    it('keeps its text with nothing to release', async () => {
      await open(null);

      expect(note('A receber')).toBe('Ainda a liberar');
    });

    it('reads the day in Brasilia, in a browser of another zone', async () => {
      process.env['TZ'] = 'America/Manaus';
      expect(new Date(at).getDate()).toBe(29);

      now('2026-12-29T13:00:00.000Z');
      await open({ at, amount: 9881 });

      // Lido em Manaus, 30/12 seria 29/12, e portanto "hoje".
      expect(note('A receber')).toBe('R$ 98,81 em 30/12');
    });
  });
});
