import { Injectable, OnDestroy } from '@angular/core';

/** Para onde a página vai depois que a sessão mudou. */
export type SessionChangeTarget = '/dashboard' | '/login';

const CHANNEL = 'hockpay-session';

/**
 * A sessão do lojista vale para todas as abas, e a tela de cada aba não.
 *
 * Trocar loja ou ambiente, criar loja, entrar e sair re-emitem (ou apagam) os
 * cookies httpOnly, que valem para a origem inteira. A aba que trocou recarrega
 * sozinha; as outras continuariam mostrando a loja e o ambiente antigos
 * enquanto as requisições delas já saem com a sessão nova. Este serviço avisa
 * as outras abas, e cada uma recarrega para o mesmo destino.
 *
 * Também é o único lugar que faz o reload duro, para que os testes troquem a
 * navegação por um espião em vez de derrubar o jsdom.
 */
@Injectable({ providedIn: 'root' })
export class SessionSyncService implements OnDestroy {
  private readonly channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);

  constructor() {
    if (this.channel) {
      this.channel.onmessage = (event: MessageEvent<{ target?: SessionChangeTarget }>) => {
        const target = event.data?.target;
        // A página inicial não mostra nada da sessão, e quem entra por outra aba deixou
        // aberta nesta a lista de passos: recarregar só tiraria a pessoa de lá.
        if (location.pathname === '/') return;
        if (target === '/dashboard' || target === '/login') {
          this.reload(target);
        }
      };
    }
  }

  /** Avisa as outras abas e recarrega esta. */
  changed(target: SessionChangeTarget): void {
    this.announce(target);
    this.reload(target);
  }

  /** Só avisa as outras abas: esta segue o próprio fluxo. */
  announce(target: SessionChangeTarget): void {
    this.channel?.postMessage({ target });
  }

  /** Reload duro: nenhum estado em memória da sessão anterior sobrevive. */
  reload(target: SessionChangeTarget): void {
    window.location.href = target;
  }

  ngOnDestroy(): void {
    this.channel?.close();
  }
}
