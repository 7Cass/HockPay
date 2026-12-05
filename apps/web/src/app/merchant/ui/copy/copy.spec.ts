import { TestBed } from '@angular/core/testing';

import { MerCopy } from './copy';

describe('MerCopy', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  function setClipboard(clipboard: unknown): void {
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  }

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });

  async function render(value: string) {
    const fixture = TestBed.createComponent(MerCopy);
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('truncate', 0);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    button.click();
    // A escrita no clipboard é uma promessa: o check só pode vir depois dela.
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    return {
      mark: (fixture.nativeElement.querySelector('.mark') as HTMLElement).textContent?.trim(),
      label: button.getAttribute('aria-label'),
      manual: fixture.nativeElement.querySelector('.manual') as HTMLElement | null,
    };
  }

  it('marca copiado só depois que o clipboard confirmou', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const view = await render('hk_test_secret');

    expect(writeText).toHaveBeenCalledWith('hk_test_secret');
    expect(view.mark).toBe('✓');
    expect(view.label).toBe('Copiado');
    expect(view.manual).toBeNull();
  });

  it('não mostra o check quando o clipboard não existe (contexto inseguro)', async () => {
    setClipboard(undefined);

    const view = await render('hk_test_secret');

    expect(view.mark).not.toBe('✓');
    expect(view.label).not.toBe('Copiado');
    expect(view.manual?.textContent).toContain('selecione e copie');
  });

  it('não mostra o check quando a escrita é recusada', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) });

    const view = await render('whsec_123');

    expect(view.mark).not.toBe('✓');
    expect(view.manual).not.toBeNull();
  });
});
