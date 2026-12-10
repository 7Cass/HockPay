/**
 * O motivo da Recusa, como a mesa o mostra.
 *
 * O rótulo do método e da Bandeira vem do mesmo lugar que o do console do
 * lojista (`api-contracts.ts`). O motivo da Recusa aparece como o código que a
 * API gravou (`insufficient_funds`), porque é o código que o lojista vê no
 * webhook e na própria integração; a frase em português mora só no console do
 * lojista.
 */
/** O código da Recusa, só num cartão que falhou; `null` no resto. */
export function declineCode(payment: {
  readonly paymentMethod?: string | null;
  readonly status: string;
  readonly failedReason?: string | null;
}): string | null {
  if (payment.paymentMethod !== 'CREDIT_CARD' || payment.status !== 'FAILED') return null;
  return payment.failedReason || null;
}
