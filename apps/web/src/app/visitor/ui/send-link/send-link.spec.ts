import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SendLink } from './send-link';

describe('SendLink', () => {
  const copied: string[] = [];

  beforeEach(() => {
    copied.length = 0;
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator) as object, {
        clipboard: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  async function press(share?: (data: ShareData) => Promise<void>) {
    Object.assign(navigator, { share });
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(SendLink);
    await fixture.whenStable();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    button.click();
    await new Promise((settled) => setTimeout(settled));
    await fixture.whenStable();
    return button.querySelector('.says > :not(.is-away)')!.textContent.trim();
  }

  it('hands the phone the address of the first step', async () => {
    const shared: (string | undefined)[] = [];
    await press((data) => Promise.resolve(void shared.push(data.url)));

    expect(shared).toEqual([`${location.origin}/#subir`]);
    expect(copied).toEqual([]);
  });

  it('copies it where the phone has no way to share', async () => {
    expect(await press()).toBe('Link copiado');
    expect(copied).toEqual([`${location.origin}/#subir`]);
  });

  it('does nothing for whoever closed the share sheet', async () => {
    const says = await press(() => Promise.reject(new DOMException('', 'AbortError')));

    expect(says).toBe('Enviar o link ao meu computador');
    expect(copied).toEqual([]);
  });
});
