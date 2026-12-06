import type { Tone } from '../ui/tone';

/**
 * A Suspeita, como a mesa a recebe e a lê.
 *
 * Os tipos moram aqui, como os da loja (`store.ts`), e os serviços os
 * importam: a tela e o serviço falam da mesma Suspeita sem que um dependa do
 * outro.
 *
 * Dois nomes, cada um para uma coisa: o **veredito** é o que o operador
 * escolhe (`confirmed` ou `dismissed`, como a API os aceita); o **status** é
 * onde a Suspeita fica (`OPEN`, e depois `CONFIRMED` ou `DISMISSED`). A trilha
 * grava o veredito já como status.
 */

export type SuspicionReference = 'STORE_AVERAGE' | 'FLOOR';

export type SuspicionStatus = 'OPEN' | 'CONFIRMED' | 'DISMISSED';

/** Os dois status em que um veredito deixa a Suspeita. */
export type ResolvedSuspicionStatus = Exclude<SuspicionStatus, 'OPEN'>;

/** Os dois vereditos, como a API os aceita. Decidir é definitivo. */
export type SuspicionVerdict = 'confirmed' | 'dismissed';

/** O que o motor viu quando levantou a Suspeita, congelado. Centavos. */
export interface VolumeEvidence {
  measure: number;
  storeAverage: number;
  floor: number;
  threshold: number;
  reference: SuspicionReference;
  windowStart: string;
  windowEnd: string;
  /** A tela só conta; ver os pagamentos é investigar a loja. */
  paymentIds: string[];
}

/**
 * Uma Suspeita da loja, como `GET /operator/stores/:id/suspicions` e a decisão
 * a devolvem: sem a loja ao lado. Resolvida, traz motivo, operador
 * (`resolvedBy`) e data.
 */
export interface StoreSuspicion {
  id: string;
  storeId: string;
  type: 'VOLUME' | (string & {});
  status: SuspicionStatus;
  evidence: VolumeEvidence;
  reason: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  /** Quando o motor a levantou. */
  createdAt: string;
}

/** Uma Suspeita da lista de abertas (`GET /operator/suspicions`), com a loja. */
export interface OperatorSuspicion extends StoreSuspicion {
  store: { id: string; name: string; slug: string };
}

export const SUSPICION_REFERENCE_LABEL: Readonly<Record<SuspicionReference, string>> = {
  STORE_AVERAGE: 'Média da loja',
  FLOOR: 'Piso',
};

/**
 * O nome de cada status, o único lugar onde ele é escrito: a tabela da loja,
 * a linha da trilha e o aviso depois de decidir leem daqui.
 */
export const SUSPICION_STATUS_LABEL: Readonly<Record<SuspicionStatus, string>> = {
  OPEN: 'Aberta',
  CONFIRMED: 'Confirmada',
  DISMISSED: 'Descartada',
};

/** Confirmar não suspende nada; o tom só diz o que o operador concluiu. */
export const SUSPICION_STATUS_TONE: Readonly<Record<SuspicionStatus, Tone>> = {
  OPEN: 'warn',
  CONFIRMED: 'bad',
  DISMISSED: 'neutral',
};

/** Onde cada veredito deixa a Suspeita. */
export const VERDICT_STATUS: Readonly<Record<SuspicionVerdict, ResolvedSuspicionStatus>> = {
  confirmed: 'CONFIRMED',
  dismissed: 'DISMISSED',
};
