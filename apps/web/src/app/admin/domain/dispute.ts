import type { Tone } from '../ui/tone';
import type { DisputeDecider, DisputeStatus, DisputeView } from './api-contracts';

/**
 * A Disputa como a mesa a lê (docs/adr/0015).
 *
 * Os DTOs, o nome de cada status e a tradução do motivo vêm de `core/` pela
 * costura (`api-contracts.ts`, ADR 0009): a forma é a da API, e o console do
 * lojista escreve o status e o motivo com as mesmas palavras. Aqui fica só o
 * que é da mesa: o desfecho que ela decide, o tom de cada status e o nome de
 * quem decidiu.
 *
 * O **motivo** é o código cru do emissor (`fraudulent`), que a mesa mostra
 * como veio, com a tradução ao lado. O **motivo da decisão** é outra coisa: o
 * texto que o operador escreve, e que vai para a Trilha da mesa.
 */

export {
  DISPUTE_STATUS_LABEL,
  disputeReasonLabel,
  type DisputeDecider,
  type DisputeStatus,
} from './api-contracts';

/** Os dois desfechos que a mesa decide, como a API os aceita. */
export type DisputeOutcome = 'WON' | 'LOST';

/**
 * Uma Disputa da fila (`GET /operator/disputes`) e do detalhe: a Disputa
 * como o lojista a recebe, mais a loja. Cada uma traz o próprio ambiente.
 */
export type DeskDispute = DisputeView & { store: { id: string; name: string; slug: string } };

/** Em análise é o que espera a mesa; aberta ainda espera o lojista. */
export const DISPUTE_STATUS_TONE: Readonly<Record<DisputeStatus, Tone>> = {
  OPEN: 'warn',
  UNDER_REVIEW: 'info',
  WON: 'ok',
  LOST: 'bad',
};

export const DISPUTE_DECIDER_LABEL: Readonly<Record<DisputeDecider, string>> = {
  OPERATOR: 'Mesa',
  SYSTEM: 'Prazo vencido',
  SIMULATION: 'Simulação',
};

/** OPEN e UNDER_REVIEW: o dinheiro está retido e o caso não fechou. */
export const OPEN_DISPUTE_STATUSES: readonly DisputeStatus[] = ['OPEN', 'UNDER_REVIEW'];
