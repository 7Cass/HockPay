import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ApiClientService } from '../../../core/services/api-client.service';
import { AuthService } from '../../../core/services/auth.service';
import { SessionSyncService } from '../../../core/services/session-sync.service';
import { OperatorAuthService } from '../../services/operator-auth.service';
import { OperatorReloadService } from '../../services/operator-reload.service';
import { AdminShell } from './admin-shell';

describe('AdminShell', () => {
  let api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  let reloader: { reload: ReturnType<typeof vi.fn> };

  // O toaster do shell consulta `prefers-reduced-motion`; jsdom não tem.
  beforeAll(() => {
    window.matchMedia ??= ((query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
  });

  async function render() {
    api = { get: vi.fn(), post: vi.fn() };
    reloader = { reload: vi.fn() };

    TestBed.configureTestingModule({
      imports: [AdminShell],
      providers: [
        provideRouter([]),
        { provide: ApiClientService, useValue: api },
        { provide: OperatorReloadService, useValue: reloader },
      ],
    });

    const operatorAuth = TestBed.inject(OperatorAuthService);
    operatorAuth.isAuthenticated.set(true);
    operatorAuth.currentOperator.set({
      id: 'operator-1',
      name: 'Ana Mesa',
      email: 'ana@hockpay.dev',
    });

    const fixture = TestBed.createComponent(AdminShell);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;

    return {
      operatorAuth,
      el,
      settle: async () => {
        await fixture.whenStable();
      },
      /**
       * Sair mora dentro do menu do crachá, e o menu só existe no DOM depois de
       * aberto. É o mesmo caminho que o operador faz.
       */
      openExit: () => {
        el.querySelector<HTMLButtonElement>('.who-trigger')!.click();
        fixture.detectChanges();
        return el.querySelector<HTMLButtonElement>('.who-exit')!;
      },
    };
  }

  it('names who is at the desk, and marks the surface as the admin', async () => {
    const { el } = await render();

    expect(el.querySelector('.who-name')?.textContent?.trim()).toBe('Ana Mesa');
    expect(el.querySelector('.who-mail')?.textContent?.trim()).toBe('ana@hockpay.dev');
    expect(el.querySelector('adm-avatar')?.textContent?.trim()).toBe('AM');
    expect(el.querySelector('.brand-tag')?.textContent?.trim()).toBe('admin');
  });

  it('offers the desk destinations and nothing from the merchant dashboard', async () => {
    const { el } = await render();

    const hrefs = Array.from(el.querySelectorAll('.adm-nav-item')).map((a) =>
      a.getAttribute('href'),
    );

    expect(hrefs).toEqual([
      '/operator',
      '/operator/suspicions',
      '/operator/disputes',
      '/operator/audit-logs',
    ]);
    expect(el.querySelector('a[href^="/dashboard"]')).toBeNull();
  });

  it('leaves through the operator endpoint and reloads into the desk login', async () => {
    const { openExit } = await render();
    api.post.mockReturnValueOnce(of(undefined));

    openExit().click();

    expect(api.post).toHaveBeenCalledWith('/operator/auth/logout', {});
    // Reload duro, não navegação: nada da sessão anterior fica em memória.
    expect(reloader.reload).toHaveBeenCalledOnce();
  });

  it('sends the desk to its login when the session dies mid-use', async () => {
    const { operatorAuth, settle } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    operatorAuth.markSignedOut();
    await settle();

    expect(navigate).toHaveBeenCalledWith(['/operator/login']);
  });

  it('keeps the merchant session untouched when the desk logs out', async () => {
    const { openExit } = await render();
    const merchant = TestBed.inject(AuthService);
    merchant.isAuthenticated.set(true);

    api.post.mockReturnValueOnce(of(undefined));
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    openExit().click();

    expect(merchant.isAuthenticated()).toBe(true);
  });

  it('lets the operator try again when leaving fails', async () => {
    const { openExit, settle } = await render();
    api.post.mockReturnValueOnce(throwError(() => new Error('boom')));

    const exit = openExit();
    exit.click();
    await settle();

    expect(exit.disabled).toBe(false);
  });

  it('does not reload when a merchant signs in or out in another tab', async () => {
    class FakeChannel {
      static open: FakeChannel[] = [];
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(readonly name: string) {
        FakeChannel.open.push(this);
      }
      postMessage(data: unknown): void {
        for (const other of FakeChannel.open) {
          if (other !== this && other.name === this.name) {
            other.onmessage?.({ data } as MessageEvent);
          }
        }
      }
      close(): void {}
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    const merchantReload = vi
      .spyOn(SessionSyncService.prototype, 'reload')
      .mockImplementation(() => undefined);

    try {
      TestBed.configureTestingModule({
        imports: [AdminShell],
        providers: [provideRouter([]), { provide: ApiClientService, useValue: { post: vi.fn() } }],
      });
      TestBed.inject(OperatorAuthService).isAuthenticated.set(true);
      const fixture = TestBed.createComponent(AdminShell);
      await fixture.whenStable();

      new FakeChannel('hockpay-session').postMessage({ target: '/login' });
      new FakeChannel('hockpay-session').postMessage({ target: '/dashboard' });

      expect(merchantReload).not.toHaveBeenCalled();
    } finally {
      merchantReload.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
