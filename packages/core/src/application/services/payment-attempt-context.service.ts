import { PaymentObject } from '../../domain/entities/payment.entity';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';

export interface PaymentAttemptContext {
  paymentLinkId?: string;
  paymentOrigin?: string;
  attemptNumber?: number;
  attemptCount?: number;
  isLatestAttempt?: boolean;
}

export type PaymentAttemptView = PaymentObject & PaymentAttemptContext;
export type PaymentWithAttemptContext = PaymentAttemptView;

export function enrichPaymentAttempts(payments: PaymentObject[]): PaymentWithAttemptContext[] {
  const groupedByPixCharge = new Map<string, PaymentObject[]>();

  for (const payment of payments) {
    if (!payment.pixChargeId) continue;
    const current = groupedByPixCharge.get(payment.pixChargeId) ?? [];
    current.push(payment);
    groupedByPixCharge.set(payment.pixChargeId, current);
  }

  const contextByPaymentId = new Map<string, PaymentAttemptContext>();

  for (const group of groupedByPixCharge.values()) {
    const ordered = [...group].sort(compareAttemptsAscending);
    const attemptCount = ordered.length;

    ordered.forEach((payment, index) => {
      contextByPaymentId.set(payment.id, {
        paymentLinkId: getStringMetadata(payment, 'paymentLinkId'),
        paymentOrigin: getStringMetadata(payment, 'origin'),
        attemptNumber: index + 1,
        attemptCount,
        isLatestAttempt: index === attemptCount - 1,
      });
    });
  }

  return payments.map((payment) => ({
    ...payment,
    ...contextByPaymentId.get(payment.id),
  }));
}

export function enrichPaymentAttempt(
  payment: PaymentObject,
  relatedAttempts: PaymentObject[],
): PaymentWithAttemptContext {
  return (
    enrichPaymentAttempts([
      ...relatedAttempts.filter((attempt) => attempt.id !== payment.id),
      payment,
    ]).find((attempt) => attempt.id === payment.id) ?? payment
  );
}

function compareAttemptsAscending(a: PaymentObject, b: PaymentObject): number {
  const createdDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  if (createdDiff !== 0) return createdDiff;
  return a.id.localeCompare(b.id);
}

function getStringMetadata(payment: PaymentObject, key: string): string | undefined {
  const value = payment.metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * O payload de um evento `payment.*`: o pagamento com o contexto de tentativa
 * (`attemptNumber`, `attemptCount`, `isLatestAttempt`) que o catalogo publica
 * para todos eles. Antes so `payment.confirmed` e a falha de link levavam os
 * campos; estorno, liberacao, expiracao e falha saiam sem.
 *
 * As tentativas sao as que dividem a mesma PixCharge, lidas na transacao do
 * chamador; a versao em memoria do proprio pagamento vence a do banco.
 */
export async function paymentEventPayload(
  paymentRepository: Pick<IPaymentRepository, 'findByPixChargeIdAndStoreId'>,
  payment: PaymentObject,
): Promise<PaymentWithAttemptContext> {
  const relatedAttempts = payment.pixChargeId
    ? await paymentRepository.findByPixChargeIdAndStoreId(payment.pixChargeId, payment.storeId)
    : [];
  return enrichPaymentAttempt(
    payment,
    relatedAttempts.map((attempt) => attempt.toObject()),
  );
}
