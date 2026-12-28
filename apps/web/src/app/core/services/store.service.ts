import { inject, Injectable, signal } from '@angular/core';
import { ApiClientService } from './api-client.service';
import { AuthService } from './auth.service';
import { SessionSyncService } from './session-sync.service';
import type { CommercialTerms } from '../models/commercial-terms';
import { map, Observable, switchMap, tap } from 'rxjs';

export type StoreLiveStatus = 'NOT_REQUESTED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export interface Store {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  liveStatus: StoreLiveStatus;
  liveStatusReason?: string;
  liveStatusChangedAt?: string;
  commercialTerms: CommercialTerms;
  city?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListStoresResponse {
  stores: Store[];
}

export interface SwitchStoreResponse {
  expiresIn: number;
  store: Pick<Store, 'id' | 'name' | 'slug'>;
}

export interface CreateStoreDto {
  name: string;
  slug?: string;
}

export interface CreateStoreResponse {
  store: Store;
  expiresIn: number;
}

@Injectable({
  providedIn: 'root',
})
export class StoreService {
  private readonly api = inject(ApiClientService);
  private readonly authService = inject(AuthService);
  private readonly sync = inject(SessionSyncService);

  /** Reactive list of stores for the current merchant. */
  readonly stores = signal<Store[]>([]);

  /** Currently selected store. */
  readonly currentStore = signal<Store | null>(null);

  /**
   * A última leitura de `/stores` falhou. Sem isto, "não há loja carregada"
   * parecia "a loja nunca pediu LIVE", e o seletor dava um motivo falso.
   */
  readonly loadFailed = signal(false);

  /**
   * Fetches all stores for the authenticated merchant.
   * Updates the internal stores signal.
   */
  loadStores(): Observable<ListStoresResponse> {
    return this.api.get<ListStoresResponse>('/stores').pipe(
      tap({ error: () => this.loadFailed.set(true) }),
      tap((response) => {
        this.loadFailed.set(false);
        this.stores.set(response.stores);

        const selectedStore = this.currentStore();
        if (selectedStore) {
          const refreshedStore = response.stores.find((s) => s.id === selectedStore.id);
          if (refreshedStore) {
            this.currentStore.set(refreshedStore);
            return;
          }
        }

        // If a store is not yet selected in memory
        if (response.stores.length > 0) {
          const savedStoreId = this.authService.currentUser()?.currentStoreId;

          if (savedStoreId) {
            // Select the store the user actually has saved in the DB
            const savedStore = response.stores.find((s) => s.id === savedStoreId);
            this.currentStore.set(savedStore || response.stores[0]);
          } else {
            // Fallback to the first store if they don't have one saved
            this.currentStore.set(response.stores[0]);
          }
        } else {
          this.currentStore.set(null);
        }
      }),
    );
  }

  /**
   * Switches the active store context via the API.
   * The backend will issue new tokens scoped to the selected store.
   */
  switchStore(storeId: string): Observable<SwitchStoreResponse> {
    return this.api
      .post<SwitchStoreResponse>(`/auth/switch-store/${storeId}`, {})
      .pipe(tap(() => this.redirectToDashboard()));
  }

  /**
   * Creates a new store for the authenticated merchant.
   * Auto-selects the new store after creation.
   */
  createStore(dto: CreateStoreDto): Observable<CreateStoreResponse> {
    return this.api.post<CreateStoreResponse>('/stores', dto).pipe(
      tap((response) => {
        this.stores.update((stores) => [
          ...stores.filter((store) => store.id !== response.store.id),
          response.store,
        ]);
        this.currentStore.set(response.store);
      }),
      switchMap((response) => this.authService.hydrateCurrentUser().pipe(map(() => response))),
      tap(() => this.redirectToDashboard()),
    );
  }

  updateProfile(storeId: string, input: { name: string; city?: string }): Observable<Store> {
    return this.api.patch<{ store: Store }>(`/stores/${storeId}`, input).pipe(
      tap((response) => {
        this.stores.update((stores) =>
          stores.map((store) => (store.id === response.store.id ? response.store : store)),
        );
        this.currentStore.set(response.store);
      }),
      map((response) => response.store),
    );
  }

  /**
   * Pede a habilitacao LIVE para a mesa. TEST nunca dependeu disso e
   * continua nao dependendo.
   */
  requestLiveEnablement(storeId: string): Observable<Store> {
    return this.api.post<{ store: Store }>(`/stores/${storeId}/live-request`, {}).pipe(
      tap((response) => {
        this.stores.update((stores) =>
          stores.map((store) => (store.id === response.store.id ? response.store : store)),
        );
        this.currentStore.set(response.store);
      }),
      map((response) => response.store),
    );
  }

  private redirectToDashboard(): void {
    // Hard reload to prevent memory leakage between tenants
    // and inject cleanly the new HttpOnly cookies into the new session. The
    // other tabs share those cookies, so they reload too.
    this.sync.changed('/dashboard');
  }
}
