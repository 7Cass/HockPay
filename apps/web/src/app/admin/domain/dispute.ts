import type { Tone } from '../ui/tone';
import type { ApiEnvironment, CardBrand, PaymentStatus } from './api-contracts';

/**
 * A Disputa, como a mesa a recebe e a lê (docs/adr/0015).
 *
 * Os tipos moram aqui, como os da Suspeita: a tela e o serviço falam da mesma
 * Disputa sem que um dependa do outro. O console do lojista tem os dele; as
 * duas pastas não dividem código de tela (ADR 0009).
 *
 * O **motivo** é o código cru do emissor (`fraudulent`), que a mesa mostra
 * como veio, com a tradução ao lado. O **motivo da decisão** é outra coisa: o
 * texto que o operador escreve, e que vai para a Trilha da mesa.
 */

export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'WON' | 'LOST';

/** Os dois desfechos que a mesa decide, como a API os aceita. */
export type DisputeOutcome = 'WON' | 'LOST';

export type DisputeDecider = 'OPERATOR' | 'SYSTEM' | 'SIMULATION';

export interface DisputeEvidence {
  text: string;
  trackingCode: string | null;
  deliveredAt: string | null;
  orderUrl: string | null;
  submittedAt: string;
}

export interface DisputeDecision {
  by: DisputeDecider;
  operatorId: string | null;
  reason: string | null;
  decidedAt: string;
}

/** O pagamento como a Disputa o resume: o bastante para reconhecer a venda. */
export interface DisputePayment {
  id: string;
  status: PaymentStatus;
  amount: number;
  totalRefunded: number;
  currency: string;
  paymentMethod: string;
  card: { brand: CardBrand; last4: string } | null;
  externalId: string | null;
  description: string | null;
  paidAt: string | null;
}

/**
 * Uma Disputa da fila (`GET /operator/disputes`) e do detalhe: a Disputa
 * inteira, o pagamento e a loja. Cada uma traz o próprio ambiente.
 */
export interface DeskDispute {
  id: string;
  storeId: string;
  environment: ApiEnvironment;
  paymentId: string;
  status: DisputeStatus;
  reason: string;
  amount: number;
  fee: number;
  currency: string;
  respondBy: string;
  evidence: DisputeEvidence | null;
  decision: DisputeDecision | null;
  openedAt: string;
  closedAt: string | null;
  updatedAt: string;
  payment: DisputePayment;
  store: { id: string; name: string; slug: string };
}

/** O nome de cada status, o único lugar onde ele é escrito. */
export const DISPUTE_STATUS_LABEL: Readonly<Record<DisputeStatus, string>> = {
  OPEN: 'Aberta',
  UNDER_REVIEW: 'Em análise',
  WON: 'Ganha',
  LOST: 'Perdida',
};

/** Em análise é o que espera a mesa; aberta ainda espera o lojista. */
export const DISPUTE_STATUS_TONE: Readonly<Record<DisputeStatus, Tone>> = {
  OPEN: 'warn',
  UNDER_REVIEW: 'info',
  WON: 'ok',
  LOST: 'bad',
};

/**
 * A tradução do motivo cru. Um código que a API já conhece e esta tela ainda
 * não degrada para ele mesmo, como na trilha.
 */
const REASON_LABEL: Readonly<Record<string, string>> = {
  fraudulent: 'Fraude',
  product_not_received: 'Produto não recebido',
  product_unacceptable: 'Produto inaceitável',
  duplicate: 'Cobrança duplicada',
};

export function disputeReasonLabel(reason: string): string {
  return REASON_LABEL[reason] ?? reason;
}

export const DISPUTE_DECIDER_LABEL: Readonly<Record<DisputeDecider, string>> = {
  OPERATOR: 'Mesa',
  SYSTEM: 'Prazo vencido',
  SIMULATION: 'Simulação',
};

/** OPEN e UNDER_REVIEW: o dinheiro está retido e o caso não fechou. */
export const OPEN_DISPUTE_STATUSES: readonly DisputeStatus[] = ['OPEN', 'UNDER_REVIEW'];
