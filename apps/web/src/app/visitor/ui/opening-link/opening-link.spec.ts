import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterLink, provideRouter } from '@angular/router';
import { OpeningLink } from './opening-link';

@Component({
  imports: [RouterLink, OpeningLink],
  template: `
    <a routerLink="/register" appOpening>Criar sandbox</a>
    <a routerLink="/register" appOpening>Criar minha sandbox</a>
    <a routerLink="/login" appOpening>Entrar</a>
  `,
})
class Page {}

@Component({ template: '' })
class Screen {}

describe('OpeningLink', () => {
  it('says that the screen is on its way, only on the link that was followed', async () => {
    let arrive = (_screen: typeof Screen) => {};
    const register = new Promise<typeof Screen>((resolve) => (arrive = resolve));
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'register', loadComponent: () => register },
          { path: 'login', component: Screen },
        ]),
      ],
    });
    const fixture = TestBed.createComponent(Page);
    await fixture.whenStable();
    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll('a')];
    const waiting = () => links.map((link) => link.getAttribute('aria-busy'));

    links[0].click();
    fixture.detectChanges();
    expect(waiting()).toEqual(['true', null, null]);
    expect(links[0].textContent).toContain('Abrindo…');

    arrive(Screen);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(waiting()).toEqual([null, null, null]);
    });

    // Quem vai depois, por outro caminho, não acende o que já tinha sido clicado.
    void TestBed.inject(Router).navigateByUrl('/login');
    fixture.detectChanges();
    expect(waiting()).toEqual([null, null, null]);
  });
});
