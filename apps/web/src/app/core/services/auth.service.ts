import { inject, Injectable, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import type { ApiEnvironment } from '../models/environment';
import { ApiClientService } from './api-client.service';
import { sessionHint } from './session-hint';
import { SessionSyncService } from './session-sync.service';
import {
  catchError,
  finalize,
  map,
  Observable,
  of,
  shareReplay,
  switchMap,
  tap,
  throwError,
} from 'rxjs';

export interface LoginDto {
  email: string;
  password?: string;
}

/** Os tokens vão só nos cookies httpOnly; o corpo nunca os traz. */
export interface LoginResponse {
  expiresIn: number;
  merchant: {
    id: string;
    email: string;
    name: string;
    document: string;
    formattedDocument: string;
    documentType: 'CPF' | 'CNPJ';
  };
}

/** O que o refresh devolve: os tokens ficam nos cookies. */
interface RefreshResponse {
  expiresIn: number;
  environment?: ApiEnvironment;
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  document: string;
  formattedDocument: string;
  documentType: 'CPF' | 'CNPJ';
  isActive: boolean;
  createdAt: string;
  currentStoreId?: string;
  /** O ambiente em que a sessão realmente está, dito pelo servidor. */
  currentEnvironment?: ApiEnvironment;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly api = inject(ApiClientService);
  private readonly sync = inject(SessionSyncService);

  /**
   * Centralized authentication state.
   * - `null`  → unknown (first load, page refresh — needs server check)
   * - `true`  → authenticated
   * - `false` → not authenticated
   */
  readonly isAuthenticated = signal<boolean | null>(null);

  /**
   * Current authenticated user profile.
   * Populated on login (from response) and on page refresh (from /merchants/me).
   */
  readonly currentUser = signal<CurrentUser | null>(null);

  /** Shared in-flight refresh request for concurrent 401 responses. */
  private refreshRequest$: Observable<unknown> | null = null;

  /**
   * Authenticates the merchant with email and password.
   * Populates currentUser with the data from the login response.
   */
  login(dto: LoginDto): Observable<LoginResponse> {
    return this.api.post<LoginResponse>('/auth/login', dto).pipe(
      switchMap((response) => this.hydrateCurrentUser().pipe(map(() => response))),
      // Outra aba aberta com outra conta passaria a mandar os cookies desta.
      tap(() => this.sync.announce('/dashboard')),
    );
  }

  /**
   * Logs out the current merchant and reloads into the login page.
   *
   * The reload is the cleanup: lojas, ambiente e telas guardam estado em
   * serviços `root`, e só um reload duro garante que o próximo lojista no mesmo
   * navegador não veja nada do anterior. Vale também quando o `POST` falha: o
   * botão disse "sair", e ficar com o estado local de pé deixava o guestGuard
   * devolvendo para o dashboard.
   */
  logout(): Observable<void> {
    return this.api.post<void>('/auth/logout', {}).pipe(
      finalize(() => {
        this.markSignedOut();
        this.sync.changed('/login');
      }),
    );
  }

  /**
   * Coordinates a token refresh across concurrent requests.
   */
  handleTokenRefresh(): Observable<unknown> {
    if (!this.refreshRequest$) {
      this.refreshRequest$ = this.api.post<RefreshResponse>('/auth/refresh', {}).pipe(
        tap((response) => {
          this.isAuthenticated.set(true);
          // O refresh reconfere a habilitação LIVE e pode rebaixar a sessão
          // para TEST. A tela que continuasse dizendo LIVE seria a mentira que o
          // EnvironmentService existe para evitar: recarrega, como na troca.
          const shown = this.currentUser()?.currentEnvironment;
          if (response?.environment && shown && response.environment !== shown) {
            this.sync.changed('/dashboard');
          }
        }),
        catchError((err: unknown) => {
          // Um 401 aqui pode ser só a corrida entre abas: outra aba girou o
          // refresh token e o browser já guarda o par novo. Quem decide é o
          // interceptor, que repete a requisição original antes de chamar
          // markSignedOut().
          if (!isUnauthorized(err)) {
            this.markSignedOut();
          }
          return throwError(() => err);
        }),
        finalize(() => {
          this.refreshRequest$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }

    return this.refreshRequest$;
  }

  /** Marks the session as gone (refresh failed and the replay confirmed it). */
  markSignedOut(): void {
    this.isAuthenticated.set(false);
    this.currentUser.set(null);
    sessionHint.forget();
  }

  /**
   * Loads the full merchant profile and updates the auth state.
   */
  hydrateCurrentUser(): Observable<CurrentUser> {
    return this.api.get<CurrentUser>('/merchants/me').pipe(
      tap((user) => {
        this.isAuthenticated.set(true);
        this.currentUser.set(user);
        sessionHint.remember();
      }),
    );
  }

  /**
   * Checks if the user is authenticated.
   *
   * Uses GET /merchants/me to both verify auth status AND hydrate user data.
   * If state is already known, returns immediately without API call.
   */
  checkAuthStatus(): Observable<boolean> {
    const currentState = this.isAuthenticated();

    if (currentState === true && !this.currentUser()) {
      return this.hydrateCurrentUser().pipe(
        map(() => true),
        catchError(() => {
          this.isAuthenticated.set(false);
          this.currentUser.set(null);
          return of(false);
        }),
      );
    }

    if (currentState !== null) {
      return of(currentState);
    }

    // Unknown state — verify with the server and hydrate user data
    return this.hydrateCurrentUser().pipe(
      map(() => true),
      catchError(() => {
        this.isAuthenticated.set(false);
        this.currentUser.set(null);
        return of(false);
      }),
    );
  }
}

function isUnauthorized(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.status === 401;
}
