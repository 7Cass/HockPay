import { Injectable } from '@angular/core';

/**
 * O reload duro da mesa, e só dela.
 *
 * Sair da mesa recarrega a aba para que nada da sessão anterior sobreviva em
 * serviços `root`. O lojista tem o seu equivalente em `SessionSyncService`, que
 * além de recarregar escuta as outras abas do lojista: reusá-lo aqui fazia a
 * mesa recarregar quando um lojista entrava ou saía noutra aba (ADR 0009, a
 * sessão da mesa não reusa nada da do lojista). A mesa não avisa nem escuta
 * outras abas: sair dela não mexe em ninguém.
 *
 * Fica num serviço para que os testes troquem a navegação por um espião em vez
 * de derrubar o jsdom.
 */
@Injectable({ providedIn: 'root' })
export class OperatorReloadService {
  /** Recarrega a aba no login da mesa, o único destino de quem sai dela. */
  reload(): void {
    window.location.href = '/operator/login';
  }
}
