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
export type SuspicionType =
  'VOLUME' | 'ATYPICAL_AMOUNT' | 'RAPID_PAYMENTS' | 'DECLINE_RATE' | 'DISPUTE_RATE';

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
   * Sobre quantos cartões a taxa foi medida: as tentativas na Taxa de Recusa
   * (docs/adr/0014), os aprovados no Índice de Disputa (docs/adr/0017), que
   * podem ser 0. Nulo nos outros tipos, cuja medida não é uma taxa.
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
   * A medida como a coluna Medida a lê, com o que a acompanha. Sem ela, a
   * coluna lê a medida com `measure`; uma taxa vem com a amostra ao lado.
   */
  readonly reading?: (evidence: SuspicionEvidence) => string;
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
 * Pontos-base, a unidade da Taxa de Recusa (docs/adr/0014) e do Índice de
 * Disputa (docs/adr/0017), em porcentagem com até duas casas: `7000` são
 * "70%", `6667` são "66,67%". Na Taxa de Recusa o Limiar pode passar de
 * "100%", numa loja que vive recusando.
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
 * A medida em porcentagem e, ao lado, as Disputas da janela e os cartões
 * aprovados. O "30 dias" é o dos aprovados: eles são sempre os do período
 * inteiro, mesmo quando uma Suspeita anterior encurta a janela das Disputas
 * (docs/adr/0017).
 */
function readDisputeRate(evidence: SuspicionEvidence): string {
  const rate = formatPercent(evidence.measure);
  if (evidence.sampleSize === null) return rate;
  const disputes = countOf(evidence.paymentIds.length, 'Disputa', 'Disputas');
  const sales = countOf(evidence.sampleSize, 'cartão aprovado', 'cartões aprovados');
  return `${rate} (${disputes} para ${sales} em 30 dias)`;
}

function countOf(count: number, one: string, many: string): string {
  return `${UP_TO_TWO_PLACES.format(count)} ${count === 1 ? one : many}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * O formato da coluna Janela, para o `DatePipe`: horas na janela de até um
 * dia, datas na que passa disso, onde duas horas soltas não diriam nada.
 */
export function suspicionWindowFormat({
  windowStart,
  windowEnd,
}: SuspicionEvidence): 'HH:mm' | 'dd/MM/yy' {
  const length = new Date(windowEnd).getTime() - new Date(windowStart).getTime();
  return length > DAY_MS ? 'dd/MM/yy' : 'HH:mm';
}

/**
 * Cada tipo, o único lugar onde o nome e a unidade dele são escritos: as duas
 * tabelas de Suspeitas e a trilha leem daqui. Um tipo novo é uma entrada nova.
 */
export const SUSPICION_TYPE_VIEW: Readonly<Record<SuspicionType, SuspicionTypeView>> = {
  VOLUME: {
    label: 'Volume',
    measure: formatCents,
    average: (cents) => `${formatCents(cents)} por hora`,
  },
  ATYPICAL_AMOUNT: {
    label: 'Valor atípico',
    measure: formatCents,
    average: (cents) => `${formatCents(cents)} por pagamento`,
  },
  RAPID_PAYMENTS: {
    label: 'Transações rápidas',
    measure: formatPayments,
    average: (hundredths) => `${TWO_PLACES.format(hundredths / 100)} por 10 min`,
  },
  DECLINE_RATE: {
    label: 'Taxa de Recusa',
    measure: formatPercent,
    reading: readDeclineRate,
    average: (basisPoints) => `${formatPercent(basisPoints)} em 30 dias`,
  },
  DISPUTE_RATE: {
    label: 'Índice de Disputa',
    measure: formatPercent,
    reading: readDisputeRate,
    average: (basisPoints) => `${formatPercent(basisPoints)} em 30 dias`,
  },
};

/**
 * Como a mesa mostra o tipo que chegou, com `reading` sempre presente. Um tipo
 * que a API já conhece, e esta tela ainda não, degrada como na trilha
 * (`audit-vocabulary.ts`) em vez de quebrar a tabela: o nome vira o próprio
 * código, e os números saem crus, sem uma unidade que seria chute.
 */
export function suspicionTypeView(type: string): Required<SuspicionTypeView> {
  const view: SuspicionTypeView = SUSPICION_TYPE_VIEW[type as SuspicionType] ?? {
    label: type,
    measure: (value) => String(value),
    average: (value) => String(value),
  };
  return { reading: (evidence) => view.measure(evidence.measure), ...view };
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
