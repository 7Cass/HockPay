import { CardDeclineReason, findTestCard } from '../constants/test-cards';
import { PaymentCard } from '../entities/payment.entity';
import { InvalidCardError } from '../errors/invalid-card.error';
import { UnknownTestCardError } from '../errors/unknown-test-card.error';

/**
 * O cartao como chega na requisicao, antes de qualquer validacao. Os campos
 * sao `unknown` de proposito: a validacao de formato e regra do dominio, e a
 * falha dela e 422 com `INVALID_CARD`, nao o 400 generico do DTO.
 */
export interface CardInput {
  number?: unknown;
  expMonth?: unknown;
  expYear?: unknown;
  cvc?: unknown;
  holderName?: unknown;
}

/** Os unicos campos que um cartao tem. Qualquer outro e `INVALID_CARD`. */
const CARD_INPUT_FIELDS: ReadonlySet<string> = new Set<keyof CardInput>([
  'number',
  'expMonth',
  'expYear',
  'cvc',
  'holderName',
]);

export type CardAuthorization =
  | {
      approved: true;
      card: PaymentCard;
      /** O Cartao de teste que contesta: a Disputa abre este tanto depois da aprovacao. */
      disputeAfterMs?: number;
    }
  | { approved: false; card: PaymentCard; declineReason: CardDeclineReason };

/**
 * Autoriza um cartao pelo catalogo de Cartoes de teste, na hora.
 *
 * A ordem das checagens e o contrato:
 * 1. formato (so os cinco campos do cartao, Luhn, mes 1-12, ano de 2 ou 4
 *    digitos, CVV de 3, titular), que falha com `INVALID_CARD`;
 * 2. numero fora do catalogo, que falha com `UNKNOWN_TEST_CARD`;
 * 3. validade no passado, que recusa com `expired_card` qualquer numero;
 * 4. o resultado que o catalogo da ao numero.
 *
 * As duas primeiras sao erro de requisicao e nao criam pagamento. As duas
 * ultimas sao a resposta do emissor: o pagamento nasce aprovado ou recusado.
 */
export function authorizeCard(input: CardInput | undefined, now: Date): CardAuthorization {
  const parsed = parseCard(input);

  const testCard = findTestCard(parsed.number);
  if (!testCard) {
    throw new UnknownTestCardError();
  }

  const card: PaymentCard = {
    brand: testCard.brand,
    last4: parsed.number.slice(-4),
    expMonth: parsed.expMonth,
    expYear: parsed.expYear,
  };

  if (isExpired(parsed.expMonth, parsed.expYear, now)) {
    return { approved: false, card, declineReason: 'expired_card' };
  }

  if (!testCard.outcome.approved) {
    return { approved: false, card, declineReason: testCard.outcome.declineReason };
  }
  return testCard.outcome.disputeAfterMs === undefined
    ? { approved: true, card }
    : { approved: true, card, disputeAfterMs: testCard.outcome.disputeAfterMs };
}

interface ParsedCard {
  number: string;
  expMonth: number;
  expYear: number;
}

function parseCard(input: CardInput | undefined): ParsedCard {
  if (!input || typeof input !== 'object') {
    throw new InvalidCardError('card', 'is required for CREDIT_CARD');
  }

  // O DTO deixa o cartao passar cru, e um campo a mais (um `cvv`, um `pan`)
  // seria um segredo que ninguem pediu. O nome do campo tambem vem de fora e
  // pode ser um numero, entao a mensagem nao o repete.
  if (Object.keys(input).some((field) => !CARD_INPUT_FIELDS.has(field))) {
    throw new InvalidCardError(
      'card',
      'accepts only number, expMonth, expYear, cvc and holderName',
    );
  }

  const number = typeof input.number === 'string' ? input.number.replace(/\s+/g, '') : undefined;
  if (!number) {
    throw new InvalidCardError('card.number', 'is required');
  }
  if (!/^\d{12,19}$/.test(number) || !passesLuhn(number)) {
    throw new InvalidCardError('card.number', 'must be 12 to 19 digits that pass the Luhn check');
  }

  const expMonth = toInteger(input.expMonth);
  if (expMonth === undefined || expMonth < 1 || expMonth > 12) {
    throw new InvalidCardError('card.expMonth', 'must be a month from 1 to 12');
  }

  const expYear = normalizeYear(input.expYear);
  if (expYear === undefined) {
    throw new InvalidCardError('card.expYear', 'must be a year with 2 or 4 digits');
  }

  if (typeof input.cvc !== 'string' || !/^\d{3}$/.test(input.cvc)) {
    throw new InvalidCardError('card.cvc', 'must be a string of 3 digits');
  }

  if (typeof input.holderName !== 'string' || input.holderName.trim().length === 0) {
    throw new InvalidCardError('card.holderName', 'is required');
  }

  return { number, expMonth, expYear };
}

function passesLuhn(number: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = number.length - 1; index >= 0; index -= 1) {
    let digit = Number(number[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Aceita o numero ou os digitos dele em texto ("07"). */
function toInteger(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : undefined;
  }
  if (typeof value === 'string' && /^\d{1,4}$/.test(value)) {
    return Number(value);
  }
  return undefined;
}

/** Ano de 2 digitos vira 20AA; de 4 fica como veio; o resto e invalido. */
function normalizeYear(value: unknown): number | undefined {
  const digits =
    typeof value === 'number' && Number.isInteger(value) && value >= 0
      ? String(value)
      : typeof value === 'string'
        ? value
        : undefined;
  if (digits === undefined) return undefined;
  if (/^\d{2}$/.test(digits)) return 2000 + Number(digits);
  if (/^\d{4}$/.test(digits)) return Number(digits);
  return undefined;
}

/** Vale ate o ultimo instante do mes de validade (UTC). */
function isExpired(expMonth: number, expYear: number, now: Date): boolean {
  const firstInstantAfter = Date.UTC(expYear, expMonth, 1);
  return now.getTime() >= firstInstantAfter;
}
