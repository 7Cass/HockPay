import { type NextRelease, brasiliaDayMonth, isBrasiliaTodayOrPast } from './api-contracts';

/**
 * Quanto cai e quando, embaixo de "A receber": `R$ 98,81 em 30/12`.
 *
 * O Saldo e a Visão geral escrevem a mesma frase daqui. A data que já venceu e
 * só espera o job também é "hoje", como a API a conta. Sem próxima Liberação
 * não há frase, e cada tela fica com o texto dela.
 *
 * O dinheiro entra já com a formatação da tela, que é quem sabe a moeda.
 */
export function nextReleaseNote(
  next: Readonly<NextRelease> | null | undefined,
  money: (cents: number) => string,
): string | null {
  if (!next) return null;

  const when = isBrasiliaTodayOrPast(next.at) ? 'hoje' : `em ${brasiliaDayMonth(next.at)}`;
  return `${money(next.amount)} ${when}`;
}
