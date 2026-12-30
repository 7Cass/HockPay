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
      blocked: page.querySelector('.held')?.lastChild?.textContent?.trim(),
    });
    const posted = () => [...page.querySelectorAll('.posted .type')].map((el) => el.textContent);
    /** Uma linha do extrato pelo começo dela, com o que tem em cada coluna. */
    const row = (label: string) =>
      [...page.querySelectorAll('.ledger tr')]
        .map((line) => [...line.children].map((cell) => cell.textContent.trim()))
        .find(([head]) => head.startsWith(label))
        ?.slice(1);
    return { page, wait, button, press, balance, posted, row };
  }

  function renderOpen() {
    const view = render();
    comeIntoView();
    view.wait(1300 + 1600);
    return view;
  }

  it('waits for the reader: nothing moves before it is on screen', () => {
    const { wait, balance, posted, row } = render();

    wait(60_000);

    expect(balance().available).toBe(money(20_000));
    expect(row('Saldo antes')).toEqual([money(20_000), money(0)]);
    expect(posted()).toEqual([]);
  });

  it('offers no way out before there is a Disputa to end', () => {
    const { page, wait } = render();
    const waiting = () => page.querySelector('.endings')?.classList.contains('is-waiting');
    comeIntoView();
    expect(waiting()).toBe(true);

    wait(1300);
    expect(waiting()).toBe(false);
  });

  it('opens by itself once seen, and takes the balance under zero', () => {
    const { page, balance, posted } = renderOpen();

    expect(balance()).toEqual({ available: money(-6_500), blocked: money(25_000) });
    expect(posted()).toEqual(['DISPUTE_OPENED', 'FEE_CHARGED']);
    expect(page.querySelector('.head')?.textContent).toContain(money(DISPUTE_FEE));
  });

  it.each([
    ['Ganhar', 18_500, 'DISPUTE_WON'],
    ['Perder', -6_500, 'DISPUTE_LOST'],
    ['Não responder', -6_500, 'DISPUTE_LOST'],
  ])('%s ends it, with nothing left blocked', (ending, available, entry) => {
    const { press, balance, posted, row } = renderOpen();

    press(ending);

    expect(balance()).toEqual({ available: money(available), blocked: money(0) });
    expect(posted()).toEqual(['DISPUTE_OPENED', 'FEE_CHARGED', entry]);
    expect(row('Saldo agora')).toEqual([money(available), money(0)]);
  });

  it('says what each entry did to each balance', () => {
    const { row } = renderOpen();

    expect(row('Disputa aberta')).toEqual([money(-25_000), `+${money(25_000)}`]);
    expect(row('Tarifa de disputa')).toEqual([money(-1_500), money(0)]);
    expect(row('A decidir')).toEqual(['', '']);
  });

  it('starts over from the balance of before, and sinks again', () => {
    const { wait, press, button, balance, posted } = renderOpen();
    press('Ganhar');

    button('Recomeçar').click();
    wait(0);
    expect(balance()).toEqual({ available: money(20_000), blocked: money(0) });
    expect(posted()).toEqual([]);

    wait(1300 + 1600);
    expect(balance()).toEqual({ available: money(-6_500), blocked: money(25_000) });
    expect(button('Perder')).toBeTruthy();
  });

  it('opens at once for the keyboard: whoever tabs on would walk past the ways out', () => {
    const { page, wait, button } = render();
    document.body.append(page);
    const controls = page.querySelector<HTMLElement>('.endings')!;
    expect(controls.tabIndex).toBe(0);

    controls.focus();
    wait(0);

    expect(document.activeElement).toBe(button('Ganhar'));
    expect(controls.tabIndex).toBe(-1);
    page.remove();
  });

  it('keeps each name on its number, above the line and under it', () => {
    const { page } = renderOpen();

    expect(page.querySelector('.below .figure .name')?.textContent).toBe('Disponível');
    expect(page.querySelector('.above .held .name')?.textContent).toBe('Bloqueado');
  });

  it('does not start over on the second half of a double click', () => {
    const { button, wait, balance } = renderOpen();

    button('Ganhar').click();
    wait(150);
    button('Recomeçar').click();
    wait(1600);

    expect(balance().available).toBe(money(18_500));
  });

  it('keeps the keyboard where the pressed button was', () => {
    const { page, press, button } = renderOpen();
    document.body.append(page);

    button('Perder').focus();
    press('Perder');

    expect(document.activeElement).toBe(button('Recomeçar'));
    page.remove();
  });

  it('gives the keyboard back to the ways out once the Disputa opens again', () => {
    const { page, press, button, wait } = renderOpen();
    document.body.append(page);
    press('Perder');

    button('Recomeçar').click();
    wait(1300 + 1600);

    expect(document.activeElement).toBe(button('Ganhar'));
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
