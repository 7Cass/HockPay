import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CardPile } from './card-pile';

describe('CardPile', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(CardPile);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const card = (tail: string) =>
      page.querySelector<HTMLButtonElement>(`button[aria-label^="Final ${tail}"]`)!;
    const press = async (button: HTMLElement) => {
      button.click();
      await fixture.whenStable();
    };
    const open = () =>
      [...page.querySelectorAll('.card[aria-pressed="true"]')].map((el) =>
        el.getAttribute('aria-label'),
      );
    return { fixture, page, card, press, open };
  }

  it('opens on a decline, and shows that the API answers 201 to it', async () => {
    const { page, open } = await render();

    expect(open()).toEqual(['Final 9995: Saldo insuficiente, número 4000 0000 0000 9995']);
    expect(page.querySelector('.reply')?.textContent).toContain('201 Created');
    expect(page.querySelector('.json')?.textContent).toContain('insufficient_funds');
  });

  it('answers for the card that was picked, one at a time', async () => {
    const { page, card, press, open } = await render();

    await press(card('4242'));

    expect(open()).toEqual(['Final 4242: Aprova, Visa, número 4242 4242 4242 4242']);
    expect(page.querySelector('.json')?.textContent).toContain('CONFIRMED');
    expect(page.querySelector('.json')?.textContent).not.toContain('failedReason');
  });

  it('sends the card that turns into a Disputa to the Disputa', async () => {
    const { page, card, press } = await render();

    await press(card('0259'));

    expect(page.querySelector('.tools a')?.getAttribute('href')).toMatch(/^\/.*#disputa$/);
  });

  describe('copying the number', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>();

    beforeEach(() => {
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      writeText.mockReset();
    });
    afterEach(() => vi.unstubAllGlobals());

    it('copies all sixteen digits, and says so until another card is picked', async () => {
      const { page, card, press } = await render();
      writeText.mockResolvedValue();
      const button = page.querySelector<HTMLButtonElement>('.tools button')!;

      await press(button);
      await vi.waitFor(() => expect(button.textContent.trim()).toBe('Número copiado'));
      expect(writeText).toHaveBeenCalledWith('4000000000009995');

      await press(card('4242'));
      expect(button.textContent.trim()).toBe('Copiar o número');
    });

    describe('when the browser refuses the clipboard', () => {
      beforeEach(() => {
        writeText.mockRejectedValue(new Error('denied'));
      });
      afterEach(() => {
        Reflect.deleteProperty(document, 'execCommand');
      });

      it('copies the old way', async () => {
        const { page, press } = await render();
        let taken = '';
        document.execCommand = () => {
          taken = (document.activeElement as HTMLTextAreaElement).value;
          return true;
        };
        const button = page.querySelector<HTMLButtonElement>('.tools button')!;

        await press(button);

        await vi.waitFor(() => expect(button.textContent.trim()).toBe('Número copiado'));
        expect(taken).toBe('4000000000009995');
      });

      it('claims no copy when that fails too, and hands the number over', async () => {
        const { page, press } = await render();
        const button = page.querySelector<HTMLButtonElement>('.tools button')!;

        await press(button);

        await vi.waitFor(() =>
          expect(page.querySelector('[role="alert"]')?.textContent).toContain('4000000000009995'),
        );
        // Embaixo do botão, com a seção no alto da janela, o aviso nasceria fora da tela.
        expect(page.querySelector('[role="alert"]')?.nextElementSibling?.className).toBe('tools');
        expect(button.textContent.trim()).toBe('Copiar o número');
      });
    });
  });
});
