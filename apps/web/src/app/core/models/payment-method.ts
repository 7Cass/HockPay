/**
 * O método de um pagamento e a Bandeira do cartão, como a API os devolve e
 * como as duas superfícies os mostram.
 *
 * Mora em `core/` porque o lojista e a mesa mostram as mesmas palavras: o
 * merchant importa daqui pela sua costura, e o admin pela dele
 * (`admin/domain/api-contracts.ts`). O motivo da Recusa não está aqui: o
 * console traduz o código, a mesa mostra o código cru.
 */

export type PaymentMethod = 'PIX' | 'CREDIT_CARD' | 'BOLETO' | 'DEBIT_CARD';

/** A Bandeira do cartão. Só as duas do catálogo de Cartões de teste existem. */
export type CardBrand = 'VISA' | 'MASTERCARD';

const METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  PIX: 'Pix',
  CREDIT_CARD: 'Cartão de crédito',
  BOLETO: 'Boleto',
  DEBIT_CARD: 'Cartão de débito',
};

const BRAND_LABELS: Readonly<Record<CardBrand, string>> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
};

/**
 * O método, por extenso. Pagamento sem o campo é de antes dele existir, quando
 * a API só aceitava Pix. Um método que a tela ainda não conhece aparece pelo
 * próprio código em vez de sumir.
 */
export function paymentMethodLabel(method?: PaymentMethod | null): string {
  if (!method) return METHOD_LABELS.PIX;
  return METHOD_LABELS[method] ?? method;
}

/** A Bandeira por extenso; uma que a tela não conhece aparece pelo código. */
export function cardBrandLabel(brand?: CardBrand | null): string {
  if (!brand) return '—';
  return BRAND_LABELS[brand] ?? brand;
}

/** "Visa •••• 4242". O Hockpay não tem o resto do número para mostrar. */
export function cardLabel(card: { readonly brand: CardBrand; readonly last4: string }): string {
  return `${cardBrandLabel(card.brand)} •••• ${card.last4}`;
}

/**
 * Um cartão recusado: o `failedReason` dele é um código de Recusa, e não o
 * texto livre de uma falha de Pix.
 */
export function isCardDecline(payment: {
  readonly paymentMethod?: PaymentMethod | null;
  readonly status: string;
}): boolean {
  return payment.paymentMethod === 'CREDIT_CARD' && payment.status === 'FAILED';
}
