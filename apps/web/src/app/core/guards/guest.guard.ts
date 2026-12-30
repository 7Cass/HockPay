import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { map, of, timeout } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { sessionHint } from '../services/session-hint';

/** With the API down the answer never comes, and the form has to open anyway. */
const WAITS_FOR_SERVER = 4000;

/**
 * Guard that prevents authenticated users from accessing auth routes (login, register).
 *
 * Reads the centralized auth state from AuthService:
 * - `true`  → redirect to /dashboard immediately (no API call)
 * - `false` → allow access immediately (no API call)
 * - `null`  → first load: call checkAuthStatus() to verify with the server, unless
 *   this browser never held a session. That is who comes from the landing, and
 *   they would wait for three answers just to hear "no". Nor does it ask again when
 *   authGuard has just asked, and is who sent the visitor here.
 */
export const guestGuard: CanActivateFn = () => {
  const router = inject(Router);
  const authService = inject(AuthService);

  const state = authService.isAuthenticated();

  if (state === true) {
    return router.createUrlTree(['/dashboard']);
  }

  const justAsked = router.currentNavigation()?.extras.state?.['ended'] !== undefined;
  if (state === false || justAsked || !sessionHint.maybe()) {
    return true;
  }

  // Unknown state — verify with the server
  return authService.checkAuthStatus().pipe(
    timeout({ first: WAITS_FOR_SERVER, with: () => of(false) }),
    map((isAuthenticated) => (isAuthenticated ? router.createUrlTree(['/dashboard']) : true)),
  );
};
