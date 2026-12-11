import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER } from 'rxjs';

import { ApiClientService } from '../domain/api-contracts';
import { ConsoleShell } from './console-shell';

describe('ConsoleShell', () => {
  // O toaster e o tema consultam `matchMedia`; jsdom não tem.
  beforeAll(() => {
    window.matchMedia ??= ((query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
  });

  async function render() {
    TestBed.configureTestingModule({
      imports: [ConsoleShell],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ApiClientService,
          useValue: { get: vi.fn(() => NEVER), post: vi.fn(() => NEVER) },
        },
      ],
    });

    const fixture = TestBed.createComponent(ConsoleShell);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    return {
      el,
      drawer: () => el.querySelector('.drawer'),
      openMenu: async () => {
        el.querySelector<HTMLButtonElement>('button[aria-label="Abrir menu"]')!.click();
        await fixture.whenStable();
      },
      press: async (key: string) => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await fixture.whenStable();
      },
    };
  }

  it('o menu leva às Disputas, logo depois dos Pagamentos', async () => {
    const shell = await render();

    const links = Array.from(shell.el.querySelectorAll<HTMLAnchorElement>('a[href]')).map((link) =>
      link.getAttribute('href'),
    );
    const payments = links.indexOf('/dashboard/payments');
    expect(payments).toBeGreaterThanOrEqual(0);
    expect(links[payments + 1]).toBe('/dashboard/disputes');
  });

  it('fecha a gaveta do celular no Escape, que é a saída de quem não usa o ponteiro', async () => {
    const shell = await render();

    await shell.openMenu();
    expect(shell.drawer()).not.toBeNull();

    await shell.press('Escape');
    expect(shell.drawer()).toBeNull();
  });
});
