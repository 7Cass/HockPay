import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { PaymentObject } from '../../domain/entities/payment.entity';
import { ITransactedRepositories } from '../../domain/repositories/unit-of-work.interface';
import { PaymentAttemptView } from '../../domain/read-models/payment-attempt';
import { paymentEventPayload } from '../services/payment-attempt-context.service';

/**
 * Grava o `payment.failed` de um pagamento que acabou de falhar: a falha
 * simulada do Pix e a Recusa do cartao. O payload e o pagamento com o contexto
 * de tentativas, que este helper devolve para quem quiser responder com ele.
 */
export async function emitPaymentFailed(
  repos: Pick<ITransactedRepositories, 'paymentRepository' | 'outboxWriter'>,
  payment: PaymentObject,
  requestId?: string,
): Promise<PaymentAttemptView> {
  const payload = await paymentEventPayload(repos.paymentRepository, payment);
  await repos.outboxWriter.save(
    OutboxEvent.create({
      aggregateType: 'Payment',
      aggregateId: payment.id,
      eventType: 'payment.failed',
      requestId,
      storeId: payment.storeId,
      environment: payment.environment,
      payload: payload as unknown as Record<string, unknown>,
    }),
  );
  return payload;
}
