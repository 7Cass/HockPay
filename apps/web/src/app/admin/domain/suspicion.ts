import type { Tone } from '../ui/tone';
import { formatCents } from './money';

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

/**
 * Os tipos de Suspeita, um conjunto fechado como no core: cada um é uma regra
 * do motor, e o tipo diz a unidade da evidência (docs/adr/0012).
 */
export type SuspicionType = 'VOLUME' | 'ATYPICAL_AMOUNT' | 'RAPID_PAYMENTS' | 'DECLINE_RATE';

export type SuspicionReference = 'STORE_AVERAGE' | 'FLOOR';

export type SuspicionStatus = 'OPEN' | 'CONFIRMED' | 'DISMISSED';

/** Os dois status em que um veredito deixa a Suspeita. */
export type ResolvedSuspicionStatus = Exclude<SuspicionStatus, 'OPEN'>;

/** Os dois vereditos, como a API os aceita. Decidir é definitivo. */
export type SuspicionVerdict = 'confirmed' | 'dismissed';

/**
 * O que o motor viu quando levantou a Suspeita, congelado. A mesma forma em
 * todo tipo; os números vêm crus, na unidade do tipo, e quem os lê é
 * `SUSPICION_TYPE_VIEW`.
 */
export interface SuspicionEvidence {
  measure: number;
  storeAverage: number;
  floor: number;
  threshold: number;
  reference: SuspicionReference;
  windowStart: string;
  windowEnd: string;
  /** A tela só conta; ver os pagamentos é investigar a loja. */
  paymentIds: string[];
  /**
   * De quantas tentativas a medida saiu. Só a Taxa de Recusa tem: uma taxa
   * sem a amostra não diz nada (docs/adr/0014). Nulo nos outros tipos.
   */
  sampleSize: number | null;
}

/**
 * Uma Suspeita da loja, como `GET /operator/stores/:id/suspicions` e a decisão
 * a devolvem: sem a loja ao lado. Resolvida, traz motivo, operador
 * (`resolvedBy`) e data.
 */
export interface StoreSuspicion {
  id: string;
  storeId: string;
  type: SuspicionType;
  status: SuspicionStatus;
  evidence: SuspicionEvidence;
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

/** Como a mesa mostra um tipo: o nome e os números da evidência. */
export interface SuspicionTypeView {
  readonly label: string;
  /**
   * Um número na unidade da medida do tipo: a medida, o piso e o limiar, que
   * são todos nessa unidade. Não é sempre dinheiro.
   */
  readonly measure: (value: number) => string;
  /**
   * A medida como a coluna Medida a lê, com o que a acompanha. Quase sempre
   * é só `measure`; uma taxa vem com a amostra ao lado.
   */
  readonly reading: (evidence: SuspicionEvidence) => string;
  /** A Média da loja, com o período dela. */
  readonly average: (value: number) => string;
}

/**
 * Até duas casas: o limiar pela média pode cair entre dois pagamentos, ou
 * entre dois pontos percentuais.
 */
const UP_TO_TWO_PLACES = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

/** Sempre duas casas, para a média abaixo de 1 não virar "0". */
const TWO_PLACES = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Centésimos de pagamento, a unidade das Transações rápidas (docs/adr/0012),
 * em pagamentos: `2000` são "20 pagamentos", `3001` são "30,01 pagamentos".
 */
function formatPayments(hundredths: number): string {
  return `${UP_TO_TWO_PLACES.format(hundredths / 100)} ${hundredths === 100 ? 'pagamento' : 'pagamentos'}`;
}

/**
 * Pontos-base, a unidade da Taxa de Recusa (docs/adr/0014), em porcentagem
 * com até duas casas: `7000` são "70%", `6667` são "66,67%". O Limiar pode
 * passar de "100%" numa loja que vive recusando.
 */
function formatPercent(basisPoints: number): string {
  return `${UP_TO_TWO_PLACES.format(basisPoints / 100)}%`;
}

/** A medida em porcentagem e, ao lado, as Recusas da janela e a amostra. */
function readDeclineRate(evidence: SuspicionEvidence): string {
  const rate = formatPercent(evidence.measure);
  if (evidence.sampleSize === null) return rate;
  return `${rate} (${evidence.paymentIds.length} de ${evidence.sampleSize} tentativas)`;
}

/**
 * Cada tipo, o único lugar onde o nome e a unidade dele são escritos: as duas
 * tabelas de Suspeitas e a trilha leem daqui. Um tipo novo é uma entrada nova.
 */
export const SUSPICION_TYPE_VIEW: Readonly<Record<SuspicionType, SuspicionTypeView>> = {
  VOLUME: {
    label: 'Volume',
    measure: formatCents,
    reading: (evidence) => formatCents(evidence.measure),
    average: (cents) => `${formatCents(cents)} por hora`,
  },
  ATYPICAL_AMOUNT: {
    label: 'Valor atípico',
    measure: formatCents,
    reading: (evidence) => formatCents(evidence.measure),
    average: (cents) => `${formatCents(cents)} por pagamento`,
  },
  RAPID_PAYMENTS: {
    label: 'Transações rápidas',
    measure: formatPayments,
    reading: (evidence) => formatPayments(evidence.measure),
    average: (hundredths) => `${TWO_PLACES.format(hundredths / 100)} por 10 min`,
  },
  DECLINE_RATE: {
    label: 'Taxa de Recusa',
    measure: formatPercent,
    reading: readDeclineRate,
    average: (basisPoints) => `${formatPercent(basisPoints)} em 30 dias`,
  },
};

/**
 * Como a mesa mostra o tipo que chegou. Um tipo que a API já conhece, e esta
 * tela ainda não, degrada como na trilha (`audit-vocabulary.ts`) em vez de
 * quebrar a tabela: o nome vira o próprio código, e os números saem crus, sem
 * uma unidade que seria chute.
 */
export function suspicionTypeView(type: string): SuspicionTypeView {
  return (
    SUSPICION_TYPE_VIEW[type as SuspicionType] ?? {
      label: type,
      measure: (value) => String(value),
      reading: (evidence) => String(evidence.measure),
      average: (value) => String(value),
    }
  );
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
