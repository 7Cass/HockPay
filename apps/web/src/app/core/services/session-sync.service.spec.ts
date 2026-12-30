import { TestBed } from '@angular/core/testing';

import { SessionSyncService } from './session-sync.service';

describe('SessionSyncService', () => {
  /** Um BroadcastChannel de mentira: as instâncias com o mesmo nome se ouvem. */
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
    close(): void {
      FakeChannel.open = FakeChannel.open.filter((channel) => channel !== this);
    }
  }

  beforeEach(() => {
    FakeChannel.open = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    history.replaceState(null, '', '/dashboard');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  function tab(): SessionSyncService {
    TestBed.resetTestingModule();
    const service = TestBed.runInInjectionContext(() => new SessionSyncService());
    vi.spyOn(service, 'reload').mockImplementation(() => undefined);
    return service;
  }

  it('a troca numa aba recarrega as outras para o mesmo destino', () => {
    const switching = tab();
    const other = tab();

    switching.changed('/dashboard');

    expect(switching.reload).toHaveBeenCalledWith('/dashboard');
    expect(other.reload).toHaveBeenCalledWith('/dashboard');
  });

  it('sair numa aba leva as outras ao login', () => {
    const leaving = tab();
    const other = tab();

    leaving.changed('/login');

    expect(other.reload).toHaveBeenCalledWith('/login');
  });

  it('anunciar não recarrega a própria aba', () => {
    const announcing = tab();
    const other = tab();

    announcing.announce('/dashboard');

    expect(announcing.reload).not.toHaveBeenCalled();
    expect(other.reload).toHaveBeenCalledWith('/dashboard');
  });

  // Quem segue os passos da página inicial entra na conta pela outra aba, e volta para cá.
  it('a página inicial fica onde está: ela não mostra nada da sessão', () => {
    history.replaceState(null, '', '/?utm_source=dev#api');
    const entering = tab();
    const landing = tab();

    entering.changed('/dashboard');

    expect(landing.reload).not.toHaveBeenCalled();
  });

  it('ignora mensagem que não é um destino conhecido', () => {
    const sender = new FakeChannel('hockpay-session');
    const other = tab();

    sender.postMessage({ target: 'https://evil.example' });

    expect(other.reload).not.toHaveBeenCalled();
  });
});
