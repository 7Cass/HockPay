import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { money } from '../../domain/money';
import { PaymentSimulator, SimStatus } from './payment-simulator';

/** Da escolha ao webhook, numa cobrança que já terminou uma vez. */
const REOPEN = 380;
const WEBHOOK = 620;
/** Quando a demonstração começa, e quanto dura inteira. */
const LAP_STARTS = 2800;
const LAP = 6800;

describe('PaymentSimulator', () => {
  let scrollTo = (_onScreen: boolean) => {};

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
          scrollTo = (isIntersecting) => notify([{ isIntersecting }]);
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(PaymentSimulator);
    const simulator = fixture.componentInstance;
    const endings: SimStatus[] = [];
    simulator.statusChange.subscribe((status) => endings.push(status));
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const printed = () => simulator.events().map((event) => event.name);
    const spoken = () => {
      fixture.detectChanges();
      return page.querySelector('[aria-live]')?.textContent;
    };
    return { simulator, endings, page, printed, spoken };
  }

  it('starts with a charge already waiting for its ending', () => {
    const { simulator, printed } = render();

    expect(simulator.status()).toBe('pending');
    expect(printed()).toEqual(['payment.created']);
  });

  it('ends the charge on the ending that was picked, and the webhook comes after it', () => {
    const { simulator, endings, printed } = render();

    simulator.choose('expired');

    expect(simulator.status()).toBe('expired');
    expect(endings).toEqual(['expired']);
    expect(printed()).toEqual(['payment.created', 'payment.expired']);

    vi.advanceTimersByTime(WEBHOOK);
    expect(printed()).toEqual(['payment.created', 'payment.expired', 'POST /seu-webhook']);
  });

  it('confirms with the net of a new store Pix', () => {
    const { simulator } = render();

    simulator.choose('confirmed');

    // R$ 250,00 a 1,19%: taxa de R$ 2,98.
    expect(simulator.events().at(-1)?.note).toBe(`líquido de ${money(24_702)}`);
  });

  it('opens a new charge to end it another way, because an ending is final', () => {
    const { simulator, endings, printed } = render();
    simulator.choose('confirmed');
    vi.advanceTimersByTime(WEBHOOK);
    const first = simulator.chargeId();

    simulator.choose('failed');

    expect(simulator.chargeId()).not.toBe(first);
    expect(simulator.picked()).toBe('failed');
    expect(printed()).toEqual(['payment.created']);

    vi.advanceTimersByTime(REOPEN);
    expect(printed()).toEqual(['payment.created', 'payment.failed']);
    // Do confirmado à falha sem passar pelo título de espera.
    expect(endings).toEqual(['confirmed', 'failed']);
  });

  it('ends only once when two endings are pressed in a row', () => {
    const { simulator, printed } = render();
    simulator.choose('confirmed');

    simulator.choose('failed');
    simulator.choose('expired');
    vi.advanceTimersByTime(REOPEN + WEBHOOK);

    expect(printed()).toEqual(['payment.created', 'payment.expired', 'POST /seu-webhook']);
  });

  it('announces what the visitor did, and never the demonstration', () => {
    const { simulator, spoken } = render();
    scrollTo(true);

    vi.advanceTimersByTime(LAP_STARTS);
    expect(simulator.status()).toBe('confirmed');
    expect(spoken()).toBe('');

    simulator.choose('failed');
    vi.advanceTimersByTime(REOPEN);
    expect(spoken()).toContain('falhou por saldo insuficiente');
  });

  describe('the demonstration', () => {
    it('ends two ways within five seconds, and rests on a charge that waits', () => {
      const { simulator, endings } = render();
      scrollTo(true);

      vi.advanceTimersByTime(LAP);
      expect(endings).toEqual(['confirmed', 'failed', 'pending']);

      vi.advanceTimersByTime(60_000);
      expect(endings).toHaveLength(3);
      expect(simulator.status()).toBe('pending');
    });

    it('stops for good on the first pick', () => {
      const { simulator, endings } = render();
      scrollTo(true);
      vi.advanceTimersByTime(LAP_STARTS - 1);

      simulator.choose('failed');
      vi.advanceTimersByTime(60_000);

      expect(endings).toEqual(['failed']);
    });

    it('waits off screen, and goes on from where it was', () => {
      const { simulator, endings } = render();
      scrollTo(true);
      vi.advanceTimersByTime(LAP_STARTS);

      scrollTo(false);
      vi.advanceTimersByTime(60_000);
      expect(endings).toEqual(['confirmed']);

      scrollTo(true);
      vi.advanceTimersByTime(LAP);
      expect(endings).toEqual(['confirmed', 'failed', 'pending']);
      expect(simulator.status()).toBe('pending');
    });

    it('does not lose what the visitor chose when they scroll away at once', () => {
      const { simulator, printed } = render();
      scrollTo(true);
      simulator.choose('confirmed');
      vi.advanceTimersByTime(WEBHOOK);

      simulator.choose('failed');
      scrollTo(false);

      expect(simulator.status()).toBe('failed');
      expect(printed()).toEqual(['payment.created', 'payment.failed', 'POST /seu-webhook']);
    });

    it('does not play for who asked for less motion', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const { endings } = render();
      scrollTo(true);

      vi.advanceTimersByTime(60_000);

      expect(endings).toEqual([]);
    });
  });

  describe('the clock of the QR', () => {
    function waiting() {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const view = render();
      scrollTo(true);
      return view;
    }

    it('runs only while the charge waits', () => {
      const { simulator } = waiting();

      vi.advanceTimersByTime(3000);
      expect(simulator.clock()).toBe('29:57');

      simulator.choose('confirmed');
      vi.advanceTimersByTime(5000);
      expect(simulator.clock()).toBe('29:57');
    });

    it('expires the charge when nobody decides', () => {
      const { simulator, printed } = waiting();

      vi.advanceTimersByTime(30 * 60_000);

      expect(simulator.status()).toBe('expired');
      expect(printed()).toContain('payment.expired');
    });
  });
});
