import { Location } from '@angular/common';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { keepPlace } from './keep-place';

@Component({
  template: `
    <main id="top" tabindex="-1">
      <section id="cenarios">
        <li id="cenario-0"></li>
        <li id="cenario-1"></li>
      </section>
      <section id="api"></section>
    </main>
  `,
})
class Landing {
  constructor() {
    keepPlace();
  }
}

/** Como na aplicação: a página nasce no outlet de dentro, depois da navegação. */
@Component({ imports: [RouterOutlet], template: `<router-outlet />` })
class Layout {}

@Component({ template: '' })
class SignUp {}

describe('keepPlace', () => {
  const scrollTo = vi.fn<(to: ScrollToOptions) => void>();
  const landedOn: string[] = [];

  /** Onde cada peça da página começa, e a altura dela. A segunda linha abre e fecha. */
  const lay = (secondRow: number) => ({
    top: { start: 0, height: 5000 + secondRow },
    cenarios: { start: 1000, height: 1000 + secondRow },
    'cenario-0': { start: 1200, height: 700 },
    'cenario-1': { start: 1900, height: secondRow },
    api: { start: 2000 + secondRow, height: 3000 },
  });
  let page = lay(100);

  beforeEach(() => {
    sessionStorage.clear();
    scrollTo.mockReset();
    landedOn.length = 0;
    page = lay(100);
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerHeight', 800);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const { start, height } = page[this.id as keyof typeof page] ?? { start: 0, height: 0 };
      return { top: start - scrollY, height } as DOMRect;
    });
    Element.prototype.scrollIntoView = function (this: Element) {
      landedOn.push(this.id);
    };
  });
  afterEach(() => {
    location.hash = '';
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function open(path: string, { hash = '', type = 'navigate' } = {}) {
    location.hash = hash;
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as never]);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: '', component: Layout, children: [{ path: '', component: Landing }] },
          { path: 'register', component: SignUp },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create(path);
    document.body.append(harness.fixture.nativeElement as HTMLElement);
    await harness.fixture.whenStable();
    return harness;
  }

  it('opens at the section in the address', async () => {
    await open('/', { hash: '#api' });

    expect(landedOn).toEqual(['api']);
  });

  it('comes back from a reload to where the reader was, and not to the section', async () => {
    vi.stubGlobal('scrollY', 2400);
    await open('/', { hash: '#api' });
    dispatchEvent(new Event('pagehide'));
    TestBed.resetTestingModule();
    landedOn.length = 0;

    vi.stubGlobal('scrollY', 0);
    await open('/', { hash: '#api', type: 'reload' });

    expect(scrollTo).toHaveBeenCalledWith({ top: 2400, behavior: 'instant' });
    expect(landedOn).toEqual([]);
  });

  /** Sai de um lugar com a segunda linha aberta, e volta com ela fechada. */
  async function leaveWithTheSecondRowOpen(at: number) {
    page = lay(900);
    vi.stubGlobal('scrollY', at);
    await open('/');
    dispatchEvent(new Event('pagehide'));
    TestBed.resetTestingModule();

    page = lay(100);
    vi.stubGlobal('scrollY', 0);
    await open('/', { type: 'reload' });
  }

  it('comes back to the same section, even if what was open above it closed', async () => {
    await leaveWithTheSecondRowOpen(3500);

    // A seção da API começava em 2900, e agora em 2100: a pessoa volta 600 px dentro dela.
    expect(scrollTo).toHaveBeenCalledWith({ top: 2700, behavior: 'instant' });
  });

  it('shows from its start the piece that came back shorter than what had gone by', async () => {
    await leaveWithTheSecondRowOpen(2050);

    expect(scrollTo).toHaveBeenCalledWith({ top: 1900, behavior: 'instant' });
  });

  it('gives the place back to who returns by the browser, with the keyboard in the page', async () => {
    const harness = await open('/');
    TestBed.inject(Router).setUpLocationChangeListener();
    vi.stubGlobal('scrollY', 3100);
    await harness.navigateByUrl('/register');
    vi.stubGlobal('scrollY', 0);

    TestBed.inject(Location).back();

    await vi.waitFor(() =>
      expect(scrollTo).toHaveBeenCalledWith({ top: 3100, behavior: 'instant' }),
    );
    expect(document.activeElement?.tagName).toBe('MAIN');
  });

  it('starts at the top for who comes from another screen, with the keyboard there too', async () => {
    const harness = await open('/register', { hash: '#api', type: 'reload' });

    await harness.navigateByUrl('/');

    expect(landedOn).toEqual([]);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).toBe('MAIN');
  });
});
