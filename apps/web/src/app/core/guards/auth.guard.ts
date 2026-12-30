import { inject } from '@angular/core';
import { RedirectCommand, Router, type CanActivateFn } from '@angular/router';
import { map, of, timeout } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { sessionHint } from '../services/session-hint';

/** Past this, the login opens and says what is going on, instead of nothing happening. */
const WAITS_FOR_SERVER = 4000;

/**
 * Guard that protects private routes (e.g., /dashboard).
 *
 * Reads the centralized auth state from AuthService:
 * - `true`  → allow access immediately (no API call)
 * - `false` → redirect to /login immediately (no API call)
 * - `null`  → first load, call checkAuthStatus() to verify with the server
 *
 * Whoever had a session, and hears from the server that it is over, arrives at the
 * login knowing it (`state.ended`).
 */
export const authGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);

  const state = authService.isAuthenticated();

  if (state === true) {
    return true;
  }

  if (state === false) {
    return router.createUrlTree(['/login']);
  }

  // Unknown state — verify with the server
  const hadSession = sessionHint.maybe();
  return authService.checkAuthStatus().pipe(
    timeout({ first: WAITS_FOR_SERVER, with: () => of(false) }),
    map(
      (isAuthenticated) =>
        isAuthenticated ||
        new RedirectCommand(router.createUrlTree(['/login']), {
          state: { ended: hadSession && !sessionHint.maybe() },
        }),
    ),
  );
};
