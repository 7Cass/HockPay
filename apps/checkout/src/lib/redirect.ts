import type { CheckoutSession } from '@/types/checkout';

/**
 * Para onde o checkout devolve o comprador, ou `undefined` se ele fica na tela.
 *
 * O estado do pagamento manda quando existe: confirmado ou liberado vai para
 * `successUrl`; expirado ou falho, para `cancelUrl`. Sem pagamento, so a sessao
 * expirada devolve (para `cancelUrl`). Pagamento pendente nunca redireciona.
 */
export function getCheckoutRedirectUrl(session: CheckoutSession): string | undefined {
  const payment = session.payment;

  if (payment) {
    if (payment.status === 'CONFIRMED' || payment.status === 'RELEASED') {
      return session.successUrl ?? undefined;
    }
    if (payment.status === 'EXPIRED' || payment.status === 'FAILED') {
      return session.cancelUrl ?? undefined;
    }
    return undefined;
  }

  if (session.status === 'EXPIRED') {
    return session.cancelUrl ?? undefined;
  }

  return undefined;
}
