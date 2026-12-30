import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterLink, provideRouter } from '@angular/router';
import { StuckNotice } from './stuck-notice';

@Component({
  imports: [RouterLink, StuckNotice],
  template: `<a routerLink="/register">Criar sandbox</a><app-stuck-notice />`,
})
class Page {}

@Component({ template: '' })
class Screen {}

describe('StuckNotice', () => {
  afterEach(() => vi.restoreAllMocks());

  async function follow({ online = true } = {}) {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter(
          [
            { path: 'register', loadComponent: () => Promise.reject(new Error('gone')) },
            { path: 'login', component: Screen },
          ],
          // A navegação que falha não precisa derrubar o teste.
        ),
      ],
    });
    const fixture = TestBed.createComponent(Page);
    const page = fixture.nativeElement as HTMLElement;
    document.body.append(page);
    await fixture.whenStable();

    const link = page.querySelector('a')!;
    link.focus();
    await TestBed.inject(Router)
      .navigateByUrl('/register')
      .catch(() => {});
    await fixture.whenStable();

    const notice = () => page.querySelector('.notice');
    const settle = () => fixture.whenStable();
    return { link, notice, settle };
  }

  it('offers the same screen again, and takes the keyboard there', async () => {
    const { notice } = await follow();

    expect(notice()?.textContent).toContain('A tela não abriu.');
    expect(document.activeElement?.getAttribute('href')).toBe('/register');
  });

  it('leaves with Esc, and the keyboard goes back to the link that was pressed', async () => {
    const { link, notice, settle } = await follow();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();

    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it('offers nothing to retry without a network, until it comes back', async () => {
    const { notice, settle } = await follow({ online: false });
    expect(notice()?.textContent).toContain('sem conexão');
    expect(notice()?.querySelector('a')).toBeNull();

    dispatchEvent(new Event('online'));
    await settle();

    expect(notice()?.textContent).toContain('A conexão voltou.');
    expect(document.activeElement?.textContent).toBe('Tentar de novo');
  });

  it('gets out of the way of the next screen', async () => {
    const { notice, settle } = await follow();

    await TestBed.inject(Router).navigateByUrl('/login');
    await settle();

    expect(notice()).toBeNull();
  });
});
