import { Dispute, DisputeObject } from '../../domain/entities/dispute.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Payment, PaymentCard, PaymentMethod } from '../../domain/entities/payment.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { IOutboxWriter } from '../../domain/repositories/outbox-writer.repository.interface';

/**
 * The payment as a Disputa shows it: enough to recognize the sale without a
 * second request. The payer stays on the payment itself.
 */
export interface DisputePaymentSummary {
  id: string;
  status: PaymentStatus;
  amount: number;
  totalRefunded: number;
  currency: string;
  paymentMethod: PaymentMethod;
  card: PaymentCard | null;
  externalId: string | null;
  description: string | null;
  paidAt: Date | null;
}

/**
 * The Disputa as the API returns it and as the `dispute.*` events carry it:
 * the whole Disputa plus a summary of its payment.
 */
export type DisputeView = DisputeObject & { payment: DisputePaymentSummary };

/** The store a Disputa is about, as the desk shows it. */
export interface DeskDisputeStoreSummary {
  id: string;
  name: string;
  slug: string;
}

/** A Disputa as the desk reads it: the merchant's view plus the store. */
export type DeskDisputeView = DisputeView & { store: DeskDisputeStoreSummary };

export function toDisputePaymentSummary(payment: Payment): DisputePaymentSummary {
  return {
    id: payment.id,
    status: payment.status,
    amount: payment.amount,
    totalRefunded: payment.totalRefunded,
    currency: payment.currency,
    paymentMethod: payment.paymentMethod,
    card: payment.card ? { ...payment.card } : null,
    externalId: payment.externalId ?? null,
    description: payment.description ?? null,
    paidAt: payment.paidAt ?? null,
  };
}

export function toDisputeView(dispute: Dispute, payment: Payment): DisputeView {
  return { ...dispute.toObject(), payment: toDisputePaymentSummary(payment) };
}

export type DisputeEventType =
  'dispute.opened' | 'dispute.evidence_submitted' | 'dispute.won' | 'dispute.lost';

/**
 * Write a `dispute.*` event to the outbox, in the caller's transaction, with
 * the Disputa and its payment as they stand after the change.
 */
export async function emitDisputeEvent(
  outboxWriter: IOutboxWriter,
  input: {
    eventType: DisputeEventType;
    dispute: Dispute;
    payment: Payment;
    requestId?: string;
  },
): Promise<DisputeView> {
  const view = toDisputeView(input.dispute, input.payment);
  await outboxWriter.save(
    OutboxEvent.create({
      aggregateType: 'Dispute',
      aggregateId: input.dispute.id,
      eventType: input.eventType,
      requestId: input.requestId,
      storeId: input.dispute.storeId,
      environment: input.dispute.environment,
      payload: view as unknown as Record<string, unknown>,
    }),
  );
  return view;
}
