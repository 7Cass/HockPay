import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { catchError, map, of, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { OperatorAuthService } from '../../admin/services/operator-auth.service';

/**
 * HTTP Interceptor — Handles authentication concerns at the HTTP LAYER ONLY.
 *
 * Responsibilities:
 * 1. Attach `withCredentials: true` to every request (sends HTTP-only cookies).
 * 2. On 401 (except refresh/login): attempt a transparent token refresh, with
 *    the session that owns the route — merchant or operator, never crossed.
 * 3. On refresh failure: replay the request once (another tab may have
 *    renewed the cookies); sign that session out only if it is still 401.
 *
 * This interceptor NEVER does routing (no `router.navigate`). Routing decisions
 * belong to the Guards and Components that consume the auth state.
 *
 * The two sessions coexist in one browser, so the branch below is a routing
 * decision about *which* session is being renewed, not a shared session with a
 * flag: a 401 on `/operator/...` must never renew — nor invalidate — the
 * merchant's, and the reverse holds just as strictly.
 *
 * This is the one place outside `admin/` that imports from it, and it is on
 * purpose: knowing about both sessions is this file's entire job. It is also
 * the reason the split into `apps/admin` gets a *second* interceptor rather
 * than a shared one — with one session per app, the branch below disappears
 * instead of being copied.
 *
 * Each session is resolved only when its own route needs a renewal, never up
 * front: building `AuthService` builds `SessionSyncService`, which listens for
 * merchant login/logout in other tabs and reloads. A desk tab that resolved it
 * on its first request would reload whenever a merchant signed in elsewhere.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);

  const clonedRequest = req.clone({ withCredentials: true });
  const isOperatorRoute = isOperatorSurface(req.url);

  return next(clonedRequest).pipe(
    catchError((error: HttpErrorResponse) => {
      const isUnauthorized = error.status === 401;
      const isAuthRoute = req.url.includes('/auth/refresh') || req.url.includes('/auth/login');

      if (isUnauthorized && !isAuthRoute) {
        const session = isOperatorRoute
          ? injector.get(OperatorAuthService)
          : injector.get(AuthService);

        return session.handleTokenRefresh().pipe(
          map(() => true),
          catchError((refreshError: unknown) => {
            // A refresh that is not a 401 already cleared the session state.
            if (!(refreshError instanceof HttpErrorResponse && refreshError.status === 401)) {
              return throwError(() => refreshError);
            }
            // A 401 may mean another tab rotated the refresh token first: the
            // server keeps the cookies on that answer and the browser already
            // holds the new pair. One replay tells a lost race from a dead
            // session; only the latter signs this session out.
            return of(false);
          }),
          switchMap((renewed) =>
            renewed
              ? next(clonedRequest)
              : next(clonedRequest).pipe(
                  catchError((replayError: HttpErrorResponse) => {
                    if (replayError.status === 401) {
                      session.markSignedOut();
                    }
                    return throwError(() => replayError);
                  }),
                ),
          ),
        );
      }

      return throwError(() => error);
    }),
  );
};

/**
 * Whether the URL belongs to the operator surface.
 *
 * Matched on the path segment, not on a substring: a merchant route whose id
 * or query happened to spell "operator" is not the desk.
 */
function isOperatorSurface(url: string): boolean {
  const path = url.split('?')[0];
  return /(^|\/)operator(\/|$)/.test(path);
}
