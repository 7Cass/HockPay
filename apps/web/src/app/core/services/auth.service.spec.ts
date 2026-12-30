import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { ApiClientService } from './api-client.service';
import { AuthService, CurrentUser, LoginResponse } from './auth.service';
import { sessionHint } from './session-hint';
import { SessionSyncService } from './session-sync.service';

describe('AuthService', () => {
  const fullUser: CurrentUser = {
    id: 'merchant-1',
    name: 'Merchant',
    email: 'merchant@example.com',
    document: '52998224725',
    formattedDocument: '529.982.247-25',
    documentType: 'CPF',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    currentStoreId: 'store-1',
  };

  let api: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let service: AuthService;
  let sync: { changed: ReturnType<typeof vi.fn>; announce: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    api = {
      get: vi.fn(),
      post: vi.fn(),
    };

    sync = { changed: vi.fn(), announce: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        { provide: ApiClientService, useValue: api },
        { provide: SessionSyncService, useValue: sync },
      ],
    });

    service = TestBed.inject(AuthService);
  });

  it('hydrates the full merchant profile after login', async () => {
    const loginResponse: LoginResponse = {
      expiresIn: 900,
      merchant: {
        id: 'merchant-1',
        name: 'Merchant',
        email: 'merchant@example.com',
        document: '52998224725',
        formattedDocument: '529.982.247-25',
        documentType: 'CPF',
      },
    };
    api.post.mockReturnValueOnce(of(loginResponse));
    api.get.mockReturnValueOnce(of(fullUser));

    const result = await firstValueFrom(
      service.login({ email: 'merchant@example.com', password: 'secret' }),
    );

    expect(result).toBe(loginResponse);
    expect(api.post).toHaveBeenCalledWith('/auth/login', {
      email: 'merchant@example.com',
      password: 'secret',
    });
    expect(api.get).toHaveBeenCalledWith('/merchants/me');
    expect(service.isAuthenticated()).toBe(true);
    expect(service.currentUser()).toEqual(fullUser);
  });

  it('leaves a hint of the session in this browser, until it is gone', async () => {
    localStorage.clear();
    api.post.mockReturnValueOnce(of({ expiresIn: 900, merchant: {} }));
    api.get.mockReturnValueOnce(of(fullUser));

    await firstValueFrom(service.login({ email: 'merchant@example.com', password: 'x' }));
    expect(sessionHint.maybe()).toBe(true);

    service.markSignedOut();
    expect(sessionHint.maybe()).toBe(false);
  });

  it('hydrates when auth is true but current user is missing', async () => {
    service.isAuthenticated.set(true);
    service.currentUser.set(null);
    api.get.mockReturnValueOnce(of(fullUser));

    await expect(firstValueFrom(service.checkAuthStatus())).resolves.toBe(true);

    expect(api.get).toHaveBeenCalledWith('/merchants/me');
    expect(service.currentUser()).toEqual(fullUser);
  });

  it('shares refresh failures with every concurrent waiter', async () => {
    const error = new Error('refresh failed');
    const refresh = new Subject<unknown>();
    api.post.mockReturnValueOnce(refresh.asObservable());

    const first = firstValueFrom(service.handleTokenRefresh());
    const second = firstValueFrom(service.handleTokenRefresh());
    refresh.error(error);

    await expect(first).rejects.toBe(error);
    await expect(second).rejects.toBe(error);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
  });

  it('reloads when a silent refresh demotes the LIVE session to TEST', async () => {
    service.currentUser.set({ ...fullUser, currentEnvironment: 'LIVE' });
    api.post.mockReturnValueOnce(of({ expiresIn: 900, environment: 'TEST' }));

    await firstValueFrom(service.handleTokenRefresh());

    expect(sync.changed).toHaveBeenCalledWith('/dashboard');
  });

  it('does not reload when the refresh keeps the environment', async () => {
    service.currentUser.set({ ...fullUser, currentEnvironment: 'LIVE' });
    api.post.mockReturnValueOnce(of({ expiresIn: 900, environment: 'LIVE' }));

    await firstValueFrom(service.handleTokenRefresh());

    expect(sync.changed).not.toHaveBeenCalled();
  });

  it('tells the other tabs after a login', async () => {
    api.post.mockReturnValueOnce(of({ expiresIn: 900, merchant: {} }));
    api.get.mockReturnValueOnce(of(fullUser));

    await firstValueFrom(service.login({ email: 'merchant@example.com', password: 'x' }));

    expect(sync.announce).toHaveBeenCalledWith('/dashboard');
  });

  it('clears the session and reloads into the login even when logout fails', async () => {
    service.isAuthenticated.set(true);
    service.currentUser.set(fullUser);
    api.post.mockReturnValueOnce(throwError(() => new Error('offline')));

    await expect(firstValueFrom(service.logout())).rejects.toThrow('offline');

    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(sync.changed).toHaveBeenCalledWith('/login');
  });
});
