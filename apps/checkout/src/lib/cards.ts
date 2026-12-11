import type { CardBrand } from '@/types/checkout';

/**
 * O lado do comprador do cartao: o catalogo de Cartoes de teste, a checagem
 * local (Luhn, Bandeira, validade, CVV) e a traducao da Recusa.
 *
 * O checkout nao depende de `@hockpay/core` (um bundle CommonJS unico, que
 * levaria o dominio inteiro ao navegador); o catalogo e copiado do catalogo
 * publico (`packages/core/src/domain/constants/test-cards.ts`, ADR 0013,
 * RUNBOOK). A checagem local so poupa o comprador de um envio que a API
 * recusaria; quem decide e a API.
 */

export const CARD_BRAND_LABELS: Record<CardBrand, string> = {
  VISA: 'Visa',
  MASTERCARD: 'Mastercard',
};

/**
 * O motivo da Recusa em portugues, por codigo. As mesmas frases do console do
 * lojista (`apps/web/.../merchant/domain/charge-outcomes.ts`).
 */
export const DECLINE_REASON_LABELS: Record<string, string> = {
  insufficient_funds: 'Saldo insuficiente',
  stolen_card: 'Cartão bloqueado (roubo ou perda)',
  incorrect_cvc: 'CVV incorreto',
  expired_card: 'Cartão vencido',
  generic_decline: 'Recusado pelo emissor',
};

export function declineReasonLabel(code: string | undefined): string {
  return (code && DECLINE_REASON_LABELS[code]) || DECLINE_REASON_LABELS.generic_decline;
}

export interface TestCardEntry {
  number: string;
  brand: CardBrand;
  /** `null` quando aprova; o codigo da Recusa quando recusa. */
  declineReason: string | null;
  /** Aprova, e o emissor contesta a compra 2 minutos depois (a Disputa). */
  contested?: true;
}

export const TEST_CARDS: readonly TestCardEntry[] = [
  { number: '4242424242424242', brand: 'VISA', declineReason: null },
  { number: '5555555555554444', brand: 'MASTERCARD', declineReason: null },
  { number: '4000000000000259', brand: 'VISA', declineReason: null, contested: true },
  { number: '4000000000009995', brand: 'VISA', declineReason: 'insufficient_funds' },
  { number: '4000000000009979', brand: 'VISA', declineReason: 'stolen_card' },
  { number: '4000000000000127', brand: 'VISA', declineReason: 'incorrect_cvc' },
  { number: '4000000000000069', brand: 'VISA', declineReason: 'expired_card' },
  { number: '4000000000000002', brand: 'VISA', declineReason: 'generic_decline' },
];

/** O que o catalogo diz de cada Cartao de teste: aprova, aprova e e contestado, ou a Recusa. */
export function testCardOutcomeLabel(card: TestCardEntry): string {
  if (card.declineReason) return declineReasonLabel(card.declineReason);
  return card.contested ? 'Aprovado, contestado em 2 min' : 'Aprovado';
}

/** `4242424242424242` -> `4242 4242 4242 4242`. */
export function groupCardNumber(digits: string): string {
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function cardDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** A Bandeira pelo BIN, como a API: 4 e Visa, 5 e Mastercard. */
export function detectCardBrand(value: string): CardBrand | null {
  const digits = cardDigits(value);
  if (digits.startsWith('4')) return 'VISA';
  if (digits.startsWith('5')) return 'MASTERCARD';
  return null;
}

export function passesLuhn(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export interface CardFormValues {
  number: string;
  expiry: string;
  cvc: string;
  holderName: string;
}

export type CardFormErrors = Partial<Record<keyof CardFormValues, string>>;

/** O cartao no formato do `card` da API. */
export interface CardPayload {
  number: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  holderName: string;
}

export type CardValidation =
  { ok: true; card: CardPayload } | { ok: false; errors: CardFormErrors };

/**
 * Confere o formulario antes de enviar. A validade vale ate o ultimo instante
 * do mes em UTC, como na API: no fuso do comprador o mes vira em outra hora.
 */
export function validateCardForm(values: CardFormValues, now: Date = new Date()): CardValidation {
  const errors: CardFormErrors = {};
  const number = cardDigits(values.number);
  if (!passesLuhn(number) || !detectCardBrand(number)) {
    errors.number = 'Número do cartão inválido.';
  }

  const expiry = /^\s*(\d{2})\s*\/\s*(\d{2})\s*$/.exec(values.expiry);
  const expMonth = expiry ? Number(expiry[1]) : NaN;
  const expYear = expiry ? 2000 + Number(expiry[2]) : NaN;
  if (!expiry || expMonth < 1 || expMonth > 12) {
    errors.expiry = 'Validade inválida. Use MM/AA.';
  } else if (now.getTime() >= Date.UTC(expYear, expMonth, 1)) {
    errors.expiry = 'Cartão vencido.';
  }

  const cvc = values.cvc.trim();
  if (!/^\d{3}$/.test(cvc)) {
    errors.cvc = 'O CVV tem 3 dígitos.';
  }

  const holderName = values.holderName.trim();
  if (!holderName) {
    errors.holderName = 'Informe o nome do titular.';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, card: { number, expMonth, expYear, cvc, holderName } };
}
