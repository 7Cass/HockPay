import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Route, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { sessionHint } from './core/services/session-hint';

/** As telas que esta lista abre: uma rota só com filhas é casca, e quem tem título são elas. */
function screens(route: Route): readonly Route[] {
  return route.children ? route.children.flatMap(screens) : [route];
}

describe('rotas', () => {
  it('toda tela tem título: sem um, a aba fica com o da tela de antes', () => {
    const untitled = routes.flatMap(screens).filter(({ title }) => !title);

    expect(untitled.map(({ path }) => path)).toEqual([]);
  });

  it('um endereço que não existe tem tela, depois de todas as outras', () => {
    expect(routes.at(-1)?.path).toBe('**');
    expect(routes.filter(({ path }) => path === '**')).toHaveLength(1);
  });

  it('quem ia para o painel com a sessão vencida lê isso no login', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    sessionHint.remember();
    const server = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const refuse = async (path: string) => {
      const [asked] = await vi.waitFor(() => {
        const found = server.match(({ url }) => url.endsWith(path));
        expect(found).toHaveLength(1);
        return found;
      });
      asked.flush(null, { status: 401, statusText: 'Unauthorized' });
    };

    const going = TestBed.inject(Router).navigateByUrl('/dashboard');
    // O interceptor tenta renovar e repete o pedido antes de dar a sessão por perdida.
    await refuse('/merchants/me');
    await refuse('/auth/refresh');
    await refuse('/merchants/me');
    await going;
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/login');
    expect((harness.fixture.nativeElement as HTMLElement).textContent).toContain(
      'Sua sessão terminou.',
    );
  });
});
