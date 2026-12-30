import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { NEVER, Observable, firstValueFrom, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { sessionHint } from '../services/session-hint';
import { guestGuard } from './guest.guard';

describe('guestGuard', () => {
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

  /** `true` deixa entrar; o resto é o endereço para onde se vai. */
  async function enter(): Promise<string | true> {
    const answer = TestBed.runInInjectionContext(() =>
      guestGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
    const settled = answer instanceof Observable ? await firstValueFrom(answer) : await answer;
    return settled instanceof UrlTree
      ? TestBed.inject(Router).serializeUrl(settled)
      : (settled as true);
  }

  it('lets a browser that never held a session in without asking the server', async () => {
    await expect(enter()).resolves.toBe(true);
    expect(checkAuthStatus).not.toHaveBeenCalled();
  });

  it('asks the server when this browser held one', async () => {
    sessionHint.remember();

    checkAuthStatus.mockReturnValueOnce(of(true));
    await expect(enter()).resolves.toBe('/dashboard');

    checkAuthStatus.mockReturnValueOnce(of(false));
    await expect(enter()).resolves.toBe(true);
  });

  it('opens the form when the server does not answer', async () => {
    vi.useFakeTimers();
    sessionHint.remember();
    checkAuthStatus.mockReturnValue(NEVER);

    const entered = enter();
    await vi.advanceTimersByTimeAsync(4000);

    await expect(entered).resolves.toBe(true);
    vi.useRealTimers();
  });

  it('does not make who authGuard sent here wait for a second silence', async () => {
    sessionHint.remember();
    checkAuthStatus.mockReturnValue(NEVER);
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: 'login', canActivate: [guestGuard], children: [] }]);

    await router.navigateByUrl('/login', { state: { ended: false } });

    expect(router.url).toBe('/login');
    expect(checkAuthStatus).not.toHaveBeenCalled();
  });

  it('sends who is already in to the dashboard, without asking again', async () => {
    isAuthenticated.set(true);

    await expect(enter()).resolves.toBe('/dashboard');
    expect(checkAuthStatus).not.toHaveBeenCalled();
  });
});
