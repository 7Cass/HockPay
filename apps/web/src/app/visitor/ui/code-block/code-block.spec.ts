import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CodeBlock } from './code-block';

const CODE = `KEY=abc

curl -s "$API"`;

describe('CodeBlock', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>();

  beforeEach(() => {
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    writeText.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(CodeBlock);
    fixture.componentRef.setInput('place', 'Terminal');
    fixture.componentRef.setInput('does', 'criar a cobrança');
    fixture.componentRef.setInput('code', CODE);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const button = page.querySelector('button')!;
    return { fixture, page, button };
  }

  it('copies the code whole, blank lines included', async () => {
    const { fixture, button } = await render();
    writeText.mockResolvedValue();
    expect(button.getAttribute('aria-label')).toBe('Copiar: criar a cobrança');

    button.click();

    await vi.waitFor(() => expect(button.textContent.trim()).toBe('Copiado'));
    expect(writeText).toHaveBeenCalledWith(CODE);
    fixture.destroy();
  });

  it('leaves the code selected when the browser refuses every way of copying', async () => {
    const { fixture, page, button } = await render();
    writeText.mockRejectedValue(new Error('denied'));

    button.click();

    await vi.waitFor(() =>
      expect(page.querySelector('[role="alert"]')?.textContent).toContain('copie pelo teclado'),
    );
    expect(getSelection()?.toString()).toContain('curl -s "$API"');
    expect(button.textContent.trim()).toBe('Copiar');
    fixture.destroy();
  });
});
