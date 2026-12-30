import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { sessionHint } from '../../domain/api-contracts';
import { SiteNav } from './site-nav';

const LINKS = [
  { id: 'cenarios', label: 'Cenários' },
  { id: 'api', label: 'API' },
];

describe('SiteNav', () => {
  let reach = (_id: string, _isIntersecting: boolean) => {};
  let sections: HTMLElement[];

  beforeEach(() => {
    reach = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          private readonly notify: (
            entries: { target: Element; isIntersecting: boolean; intersectionRatio: number }[],
          ) => void,
        ) {}
        /** Cada observador só fala do que lhe pediram para observar. */
        observe(target: Element) {
          const before = reach;
          reach = (id, isIntersecting) =>
            target.id === id
              ? this.notify([{ target, isIntersecting, intersectionRatio: +isIntersecting }])
              : before(id, isIntersecting);
        }
        disconnect() {}
      },
    );
    sections = LINKS.map(({ id }) => {
      const section = document.createElement('section');
      section.id = id;
      return section;
    });
    document.body.append(...sections);
  });
  afterEach(() => {
    sessionHint.forget();
    vi.useRealTimers();
    sections.forEach((section) => section.remove());
    vi.unstubAllGlobals();
  });

  async function render() {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const fixture = TestBed.createComponent(SiteNav);
    fixture.componentRef.setInput('links', LINKS);
    fixture.componentRef.setInput('offer', sections[0]);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const burger = page.querySelector<HTMLButtonElement>('.burger')!;
    const sheet = () => page.querySelector<HTMLElement>('.sheet');
    const current = () => page.querySelector('.nav-links [aria-current]')?.textContent.trim();
    const openMenu = async () => {
      burger.click();
      await fixture.whenStable();
    };
    return { fixture, burger, sheet, current, openMenu };
  }

  it('keeps the address it is on: `<base>` would drop the query, and reload the page', async () => {
    history.replaceState(null, '', '/?utm_source=dev');
    const { fixture } = await render();
    const page = fixture.nativeElement as HTMLElement;

    const [first] = page.querySelectorAll('.nav-links a');
    expect(first.getAttribute('href')).toBe('/?utm_source=dev#cenarios');
    history.replaceState(null, '', '/');
  });

  it('marks the section on screen, and none between them', async () => {
    const { fixture, current } = await render();
    expect(current()).toBeUndefined();

    reach('api', true);
    await fixture.whenStable();
    expect(current()).toBe('API');

    reach('api', false);
    await fixture.whenStable();
    expect(current()).toBeUndefined();
  });

  it('does not repeat the button of the page while that one is on screen', async () => {
    const { fixture, burger, openMenu } = await render();
    const page = fixture.nativeElement as HTMLElement;
    const waits = () => page.querySelector('.nav-actions')!.classList.contains('is-offered');
    expect(waits()).toBe(true);

    // O menu cobre o botão da página.
    await openMenu();
    expect(waits()).toBe(false);
    burger.click();
    await fixture.whenStable();
    expect(waits()).toBe(true);

    reach('cenarios', false);
    await fixture.whenStable();
    expect(waits()).toBe(false);
  });

  it('offers no way into an API that is down, but the one to bring it up', async () => {
    const { fixture } = await render();
    const page = fixture.nativeElement as HTMLElement;
    const offers = () =>
      [...page.querySelectorAll('.nav-actions a')].map((link) => link.textContent.trim());
    expect(offers()).toEqual(['Entrar', 'Criar sandbox']);

    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/health/ready'))
      .error(new ProgressEvent('error'));
    await fixture.whenStable();

    expect(offers()).toEqual(['Subir o projeto']);
  });

  it('offers the panel, and only it, to who already signed in from this browser', async () => {
    sessionHint.remember();
    const { fixture, openMenu, sheet } = await render();
    const page = fixture.nativeElement as HTMLElement;

    const [offer, ...others] = page.querySelectorAll('.nav-actions a');
    expect(offer.textContent.trim()).toBe('Abrir o painel');
    expect(others).toEqual([]);

    await openMenu();
    expect(sheet()!.textContent).toContain('Abrir o painel');
    expect(sheet()!.textContent).not.toContain('Entrar');
  });

  it('stays for who came by the menu, until the reader goes down by themselves', async () => {
    const { fixture } = await render();
    vi.useFakeTimers();
    const page = fixture.nativeElement as HTMLElement;
    const hidden = () => {
      fixture.detectChanges();
      return page.querySelector('.nav')!.classList.contains('is-hidden');
    };
    const goTo = (y: number) => {
      vi.stubGlobal('scrollY', y);
      dispatchEvent(new Event('scroll'));
    };

    page.querySelector<HTMLElement>('.nav-links a')!.click();
    goTo(900);
    vi.advanceTimersByTime(150);
    goTo(1800);
    expect(hidden()).toBe(false);

    vi.advanceTimersByTime(300);
    goTo(1900);
    expect(hidden()).toBe(true);
  });

  it('closes the menu with Esc, and hands the keyboard back to its button', async () => {
    const { fixture, burger, sheet, openMenu } = await render();
    await openMenu();
    sheet()!.querySelector('a')!.focus();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();

    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(burger);
  });

  it('closes the menu when the keyboard walks out of it, or on a press outside', async () => {
    const { fixture, sheet, openMenu } = await render();
    const outside = document.createElement('button');
    sections[0].append(outside);

    await openMenu();
    sheet()!.querySelector('a')!.focus();
    outside.focus();
    await fixture.whenStable();
    expect(sheet()).toBeNull();

    await openMenu();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.veil')!.click();
    await fixture.whenStable();
    expect(sheet()).toBeNull();
  });
});
