import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  GuardResult,
  RedirectCommand,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { NEVER, Observable, defer, firstValueFrom, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { sessionHint } from '../services/session-hint';
import { authGuard } from './auth.guard';

describe('authGuard', () => {
  const checkAuthStatus = vi.fn<() => Observable<boolean>>();
  const isAuthenticated = signal<boolean | null>(null);

  beforeEach(() => {
    localStorage.clear();
    checkAuthStatus.mockReset();
    isAuthenticated.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { isAuthenticated, checkAuthStatus } },
      ],
    });
  });

  // A marca da sessão é do navegador: os testes que vêm depois não a herdam.
  afterEach(() => localStorage.clear());

  /** `true` deixa entrar; o resto é para onde se vai, e o que se diz lá. */
  async function enter(): Promise<true | { to: string; ended?: unknown }> {
    const answer = TestBed.runInInjectionContext(() =>
      authGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
    const settled: GuardResult =
      answer instanceof Observable ? await firstValueFrom(answer) : await answer;
    const router = TestBed.inject(Router);
    if (settled instanceof RedirectCommand) {
      const { state } = settled.navigationBehaviorOptions ?? {};
      return { to: router.serializeUrl(settled.redirectTo), ended: state?.['ended'] };
    }
    return settled instanceof UrlTree ? { to: router.serializeUrl(settled) } : (settled as true);
  }

  it('lets in whoever the server knows', async () => {
    checkAuthStatus.mockReturnValue(of(true));

    await expect(enter()).resolves.toBe(true);
  });

  it('tells the login when the server says the session is over', async () => {
    sessionHint.remember();
    checkAuthStatus.mockReturnValue(
      defer(() => {
        sessionHint.forget();
        return of(false);
      }),
    );

    await expect(enter()).resolves.toEqual({ to: '/login', ended: true });
  });

  it('says nothing of a session to who never had one, or to who found the server down', async () => {
    checkAuthStatus.mockReturnValue(of(false));
    await expect(enter()).resolves.toEqual({ to: '/login', ended: false });

    sessionHint.remember();
    await expect(enter()).resolves.toEqual({ to: '/login', ended: false });
  });

  it('opens the login when the server does not answer', async () => {
    vi.useFakeTimers();
    sessionHint.remember();
    checkAuthStatus.mockReturnValue(NEVER);

    const entered = enter();
    await vi.advanceTimersByTimeAsync(4000);

    await expect(entered).resolves.toEqual({ to: '/login', ended: false });
    vi.useRealTimers();
  });
});
