import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RiskDesk } from './risk-desk';

describe('RiskDesk', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(RiskDesk);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const press = async (label: string) => {
      [...page.querySelectorAll('button')].find((el) => el.textContent.trim() === label)!.click();
      await fixture.whenStable();
    };
    /** Os cartões na ordem em que aparecem na mesa. */
    const row = () =>
      [...page.querySelectorAll<HTMLElement>('.card')]
        .sort((a, b) => Number(placeOf(a)) - Number(placeOf(b)))
        .map((el) => el.querySelector('.outcome')?.textContent ?? 'vazio');
    const caseText = () => page.querySelector('.case')?.textContent.replace(/\s+/g, ' ');
    return { page, press, row, caseText };
  }

  it('says nothing about nine attempts, with six of them declined', async () => {
    const { page, row, caseText } = await render();

    expect(row().filter((outcome) => outcome === 'recusou')).toHaveLength(6);
    expect(row().at(-1)).toBe('vazio');
    expect(page.querySelector('.rate')).toBeNull();
    expect(caseText()).toContain('só julga a partir de dez');
  });

  it('raises the Suspeita on the tenth, with the declined ones in front', async () => {
    const { page, press, row, caseText } = await render();

    await press('Passar o décimo cartão');

    expect(page.querySelector('.rate')?.textContent).toBe('70%');
    expect(caseText()).toContain('7 de 10 tentativas');
    expect(row().join(' ')).toBe('recusou '.repeat(7) + 'passou passou passou');
  });

  it.each([
    ['Confirmar suspeita', 'Confirmada', 'store.suspicion_confirmed'],
    ['Descartar', 'Descartada', 'store.suspicion_dismissed'],
  ])('%s stamps the case and leaves the reason on the trail', async (act, stamp, trail) => {
    const { page, press, caseText } = await render();

    await press('Passar o décimo cartão');
    await press(act);

    expect(page.querySelector('.stamp')?.textContent).toBe(stamp);
    expect(caseText()).toContain(trail);
  });

  it('keeps the keyboard on the case, from one decision to the next', async () => {
    const { page, press } = await render();
    document.body.append(page);

    await press('Passar o décimo cartão');
    expect(document.activeElement?.textContent.trim()).toBe('Confirmar suspeita');

    await press('Confirmar suspeita');
    expect(document.activeElement?.textContent.trim()).toBe('Recomeçar');
    page.remove();
  });

  it('starts over from nine', async () => {
    const { page, press, row } = await render();

    await press('Passar o décimo cartão');
    await press('Descartar');
    await press('Recomeçar');

    expect(page.querySelector('.stamp')).toBeNull();
    expect(row().at(-1)).toBe('vazio');
  });
});

function placeOf(card: HTMLElement): string {
  return card.style.getPropertyValue('--place');
}
