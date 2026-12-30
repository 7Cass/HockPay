import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BUYER_SCREENS } from '../../domain/buyer-screens';
import { Scenario, ScenarioList } from './scenario-list';

const scenario = (state: string): Scenario => ({
  state,
  tone: 'ok',
  asks: 'O pedido é liberado?',
  sent: { label: 'Você chama', code: `POST /${state}` },
  got: { label: 'Chega no seu webhook', code: `{ "${state}" }` },
  // O pedido repetido não leva o comprador a tela nenhuma.
  seen: state === 'Repetido' ? undefined : BUYER_SCREENS.confirmed,
});

describe('ScenarioList', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(ScenarioList);
    fixture.componentRef.setInput('scenarios', ['Confirmado', 'Repetido'].map(scenario));
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const heads = [...page.querySelectorAll<HTMLButtonElement>('.head')];
    const press = async (state: string) => {
      heads.find((head) => head.textContent.includes(state))!.click();
      await fixture.whenStable();
    };
    /** O estado das linhas, dito pelo botão e pela gaveta que ele controla. */
    const open = () =>
      heads.map((head) => {
        const drawer = page.querySelector<HTMLElement>(`#${head.getAttribute('aria-controls')}`)!;
        const expanded = head.getAttribute('aria-expanded') === 'true';
        expect(drawer.inert).toBe(!expanded);
        return expanded;
      });
    return { page, press, open };
  }

  it('shows the first ending open, with the request and what comes back', async () => {
    const { page, open } = await render();

    expect(open()).toEqual([true, false]);
    expect(page.querySelector('.drawer')?.textContent).toContain('POST /Confirmado');
  });

  it('shows the screen of the buyer, where there is one, and reads it out', async () => {
    const { page } = await render();
    const screens = [...page.querySelectorAll('.drawer')].map((drawer) =>
      drawer.querySelector('img')?.getAttribute('alt'),
    );

    expect(screens).toEqual([
      'Pagamento Confirmado! Pagamento simulado registrado. Nenhum e-mail ou Pix real é enviado.',
      undefined,
    ]);
  });

  // `keepPlace` devolve a pessoa à linha em que ela estava.
  it('gives each row an address', async () => {
    const { page } = await render();

    expect([...page.querySelectorAll('li')].map((row) => row.id)).toEqual([
      'cenario-0',
      'cenario-1',
    ]);
  });

  it('opens and closes each row on its own', async () => {
    const { press, open } = await render();

    await press('Repetido');
    expect(open()).toEqual([true, true]);

    await press('Confirmado');
    expect(open()).toEqual([false, true]);
  });
});
