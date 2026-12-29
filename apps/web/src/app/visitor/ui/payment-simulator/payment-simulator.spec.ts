import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PaymentSimulator } from './payment-simulator';

describe('PaymentSimulator', () => {
  function createComponent() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    return TestBed.createComponent(PaymentSimulator).componentInstance;
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('creates the charge first when a desfecho is picked from idle', () => {
    const simulator = createComponent();

    simulator.settle('failed');
    vi.advanceTimersByTime(420);

    expect(simulator.status()).toBe('pending');
    expect(simulator.events().map((event) => event.name)).toEqual(['payment.created']);
  });

  it('settles on the chosen outcome and delivers the webhook after it', () => {
    const simulator = createComponent();

    simulator.settle('expired');
    vi.advanceTimersByTime(420 + 700 + 760);

    expect(simulator.status()).toBe('expired');
    expect(simulator.settled()).toBe(true);
    expect(simulator.events().at(-1)?.name).toBe('payment.expired');

    vi.advanceTimersByTime(620);

    expect(simulator.events().map((event) => event.name)).toEqual([
      'payment.created',
      'payment.expired',
      'webhook.delivered',
    ]);
  });

  it('confirms with the net of a new store Pix, in the words of the glossary', () => {
    const simulator = createComponent();

    simulator.settle('confirmed');
    vi.advanceTimersByTime(420 + 700 + 760);

    // R$ 250,00 a 1,19%: taxa de R$ 2,98.
    const shown = [simulator.face().caption, simulator.events().at(-1)?.note];
    expect(shown).toEqual([
      'Confirmado · líquido R$ 247,02',
      'Pagamento confirmado · líquido R$ 247,02',
    ]);
  });

  it('counts the charge down only while it is pending', () => {
    const simulator = createComponent();

    simulator.charge();
    vi.advanceTimersByTime(420 + 3000);
    expect(simulator.clock()).toBe('4:57');

    simulator.settle('confirmed');
    vi.advanceTimersByTime(760);
    const frozen = simulator.clock();

    vi.advanceTimersByTime(5000);
    expect(simulator.clock()).toBe(frozen);
  });

  it('reset clears the charge and its events', () => {
    const simulator = createComponent();

    simulator.settle('confirmed');
    vi.advanceTimersByTime(420 + 700 + 760 + 620);
    simulator.reset();

    expect(simulator.status()).toBe('idle');
    expect(simulator.events()).toEqual([]);
    expect(simulator.settled()).toBe(false);
  });

  it('lets the first click take over a demo that is mid-flight', () => {
    const simulator = createComponent();

    simulator.charge(false);
    expect(simulator.busy()).toBe(true);
    expect(simulator.locked()).toBe(false);

    simulator.settle('failed');
    vi.advanceTimersByTime(420 + 700 + 760);

    expect(simulator.status()).toBe('failed');
  });

  describe('while the demo runs', () => {
    let comeIntoView = () => {};

    beforeEach(() => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
            comeIntoView = () => notify([{ isIntersecting: true }]);
          }
          observe() {}
          disconnect() {}
        },
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    /** On screen, with the first charge already waiting for its ending. */
    function startDemo() {
      TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
      const fixture = TestBed.createComponent(PaymentSimulator);
      fixture.detectChanges();
      comeIntoView();
      vi.advanceTimersByTime(600 + 420);

      const deck = (fixture.nativeElement as HTMLElement).querySelector('.deck')!;
      return { simulator: fixture.componentInstance, deck };
    }

    it('settles on its own when nobody is there', () => {
      const { simulator } = startDemo();

      vi.advanceTimersByTime(1400 + 760);

      expect(simulator.settled()).toBe(true);
    });

    it.each([
      ['a pointer', 'pointerenter', 'pointerleave'],
      ['the keyboard', 'focusin', 'focusout'],
    ])('decides nothing while %s is on the choices, and goes on after it', (_, enter, leave) => {
      const { simulator, deck } = startDemo();

      deck.dispatchEvent(new Event(enter));
      vi.advanceTimersByTime(60_000);
      expect(simulator.status()).toBe('pending');

      deck.dispatchEvent(new Event(leave));
      vi.advanceTimersByTime(1400 + 420 + 1400 + 760);
      expect(simulator.settled()).toBe(true);
    });

    it('keeps the chosen ending after they leave', () => {
      const { simulator, deck } = startDemo();

      deck.dispatchEvent(new Event('pointerenter'));
      simulator.settle('expired');
      deck.dispatchEvent(new Event('pointerleave'));
      vi.advanceTimersByTime(60_000);

      expect(simulator.status()).toBe('expired');
    });
  });
});
