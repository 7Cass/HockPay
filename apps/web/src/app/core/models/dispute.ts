/**
 * DTOs da Disputa como a API os devolve (`GET /disputes`, `GET /disputes/:id`,
 * docs/adr/0015). Os codigos ficam crus aqui; quem mostra ao lojista traduz.
 */
import type { ApiEnvironment } from './environment';
import type { PaymentStatus } from './payment';
import type { CardBrand, PaymentMethod } from './payment-method';

export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'WON' | 'LOST';

export type DisputeReason =
  'fraudulent' | 'product_not_received' | 'product_unacceptable' | 'duplicate';

export interface DisputeEvidence {
  text: string;
  trackingCode: string | null;
  deliveredAt: string | null;
  orderUrl: string | null;
  submittedAt: string;
}

export interface DisputeDecision {
  by: 'OPERATOR' | 'SYSTEM' | 'SIMULATION';
  operatorId: string | null;
  reason: string | null;
  decidedAt: string;
}

/** O pagamento como a Disputa o mostra: o bastante para reconhecer a venda. */
export interface DisputePaymentSummary {
  id: string;
  status: `${PaymentStatus}`;
  amount: number;
  totalRefunded: number;
  currency: string;
  paymentMethod: PaymentMethod;
  card: { brand: CardBrand; last4: string; expMonth: number; expYear: number } | null;
  externalId: string | null;
  description: string | null;
  paidAt: string | null;
}

export interface DisputeView {
  id: string;
  storeId: string;
  environment: ApiEnvironment;
  paymentId: string;
  status: DisputeStatus;
  reason: DisputeReason;
  amount: number;
  fee: number;
  currency: string;
  respondBy: string;
  evidence: DisputeEvidence | null;
  decision: DisputeDecision | null;
  openedAt: string;
  closedAt: string | null;
  updatedAt: string;
  payment: DisputePaymentSummary;
}

/** A Disputa como o pagamento a mostra: `dispute { id, status, reason, amount }`. */
export interface PaymentDisputeSummary {
  id: string;
  status: DisputeStatus;
  reason: DisputeReason;
  amount: number;
}

export interface ListDisputesResponse {
  disputes: DisputeView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Quanto do bloqueado as Disputas abertas e em analise seguram. */
  summary: { heldCount: number; heldAmount: number };
}

/** `POST /disputes/:id/evidence`. */
export interface DisputeEvidenceInput {
  text: string;
  trackingCode?: string;
  deliveredAt?: string;
  orderUrl?: string;
}
