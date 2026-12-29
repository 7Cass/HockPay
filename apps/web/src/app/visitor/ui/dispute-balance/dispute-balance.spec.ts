import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DISPUTE_FEE } from '../../domain/dispute-story';
import { money } from '../../domain/money';
import { DisputeBalance } from './dispute-balance';

describe('DisputeBalance', () => {
  let comeIntoView = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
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
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(DisputeBalance);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;

    const wait = (ms: number) => {
      vi.advanceTimersByTime(ms);
      fixture.detectChanges();
    };
    const button = (label: string) =>
      [...page.querySelectorAll('button')].find((el) => el.textContent.trim() === label)!;
    const press = (label: string) => {
      button(label).click();
      fixture.detectChanges();
      wait(1600);
    };
    const balance = () => ({
      // O fio de espaço depois do sinal só existe no número grande.
      available: page.querySelector('.above .figure')?.textContent.replace('\u200A', ''),
      blocked: page.querySelector('.held')?.textContent,
    });
    const posted = () =>
      [...page.querySelectorAll('.is-posted .entry-type')].map((el) => el.textContent);
    return { page, wait, button, press, balance, posted };
  }

  function renderOpen() {
    const view = render();
    comeIntoView();
    view.wait(1300 + 1600);
    return view;
  }

  it('waits for the reader: nothing moves before it is on screen', () => {
    const { wait, button, balance, posted } = render();

    wait(60_000);

    expect(balance().available).toBe(money(20_000));
    expect(posted()).toEqual([]);
    expect(button('Ganhar').disabled).toBe(true);
  });

  it('opens by itself once seen, and takes the balance under zero', () => {
    const { page, button, balance, posted } = renderOpen();

    expect(balance()).toEqual({ available: money(-6_500), blocked: money(25_000) });
    expect(posted()).toEqual(['DISPUTE_OPENED', 'FEE_CHARGED']);
    expect(button('Ganhar').disabled).toBe(false);
    expect(page.querySelector('.head')?.textContent).toContain(money(DISPUTE_FEE));
  });

  it.each([
    ['Ganhar', 18_500, 'DISPUTE_WON'],
    ['Perder', -6_500, 'DISPUTE_LOST'],
    ['Deixar vencer', -6_500, 'DISPUTE_LOST'],
  ])('%s ends it, with nothing left blocked', (ending, available, entry) => {
    const { press, balance, posted } = renderOpen();

    press(ending);

    expect(balance()).toEqual({ available: money(available), blocked: money(0) });
    expect(posted()).toEqual(['DISPUTE_OPENED', 'FEE_CHARGED', entry]);
  });

  it('goes back to the open Disputa, to try another ending', () => {
    const { press, balance, button } = renderOpen();

    press('Ganhar');
    press('Voltar à disputa aberta');

    expect(balance()).toEqual({ available: money(-6_500), blocked: money(25_000) });
    expect(button('Perder')).toBeTruthy();
  });

  it('keeps the keyboard where the pressed button was', () => {
    const { page, press, button } = renderOpen();
    document.body.append(page);

    button('Perder').focus();
    press('Perder');

    expect(document.activeElement).toBe(button('Voltar à disputa aberta'));
    page.remove();
  });

  it('jumps to the new balance for who asked for less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { wait, balance } = render();

    comeIntoView();
    wait(1300);

    expect(balance().available).toBe(money(-6_500));
  });
});
