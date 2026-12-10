/**
 * O método de um pagamento, como a mesa o mostra.
 *
 * O operador investiga um chamado e precisa saber se foi Pix ou cartão e, no
 * cartão, qual: a Bandeira e o final. O motivo da Recusa aparece como o código
 * que a API gravou (`insufficient_funds`), porque é o código que o lojista vê
 * no webhook e na própria integração; a frase em português mora só no console
 * do lojista. Degrada como a trilha: método desconhecido vira o próprio código.
 */
const METHOD_LABEL: Readonly<Record<string, string>> = {
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão de crédito',
  BOLETO: 'Boleto',
  DEBIT_CARD: 'Cartão de débito',
};

const BRAND_LABEL: Readonly<Record<string, string>> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
};

/** Pagamento sem o campo é de antes dele existir, quando só havia Pix. */
export function paymentMethodLabel(method?: string | null): string {
  if (!method) return METHOD_LABEL['PIX'];
  return METHOD_LABEL[method] ?? method;
}

/** "Visa •••• 4242". O Hockpay não tem o resto do número para mostrar. */
export function cardLabel(card: { readonly brand: string; readonly last4: string }): string {
  return `${BRAND_LABEL[card.brand] ?? card.brand} •••• ${card.last4}`;
}

/** O código da Recusa, só num cartão que falhou; `null` no resto. */
export function declineCode(payment: {
  readonly paymentMethod?: string | null;
  readonly status: string;
  readonly failedReason?: string | null;
}): string | null {
  if (payment.paymentMethod !== 'CREDIT_CARD' || payment.status !== 'FAILED') return null;
  return payment.failedReason || null;
}
