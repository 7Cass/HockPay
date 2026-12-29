import { CardBrand } from '../enums/card-brand.enum';

/**
 * O catalogo publico e fechado de Cartoes de teste (ADR 0013).
 *
 * O Hockpay e simulado em TEST e em LIVE: nenhum cartao de verdade entra. Quem
 * decide o resultado da autorizacao e o proprio numero, entre os oito daqui.
 * Qualquer outro numero, mesmo valido no Luhn, e erro de requisicao.
 *
 * Os numeros seguem a convencao que o integrador ja conhece de outros
 * gateways, passam no Luhn e tem a Bandeira no BIN (4 Visa, 5 Mastercard).
 * O catalogo e publico, mas o checkout hospedado e o dashboard nao dependem de
 * `@hockpay/core`: o checkout tem a sua copia do catalogo
 * (`apps/checkout/src/lib/cards.ts`), o dashboard a dos rotulos de Recusa
 * (`apps/web/.../merchant/domain/charge-outcomes.ts`), a landing a dela
 * (`apps/web/.../visitor/domain/test-cards.ts`), e o RUNBOOK a tabela. Mudou
 * aqui, muda la.
 */

/**
 * Os motivos de Recusa, no formato que vai em `failedReason`. Sao codigos,
 * nao texto: quem mostra ao comprador ou ao lojista traduz.
 */
export const CARD_DECLINE_REASONS = [
  'insufficient_funds',
  'stolen_card',
  'incorrect_cvc',
  'expired_card',
  'generic_decline',
] as const;

export type CardDeclineReason = (typeof CARD_DECLINE_REASONS)[number];

export function isCardDeclineReason(value: unknown): value is CardDeclineReason {
  return typeof value === 'string' && (CARD_DECLINE_REASONS as readonly string[]).includes(value);
}

export type TestCardOutcome =
  | {
      approved: true;
      /**
       * Quanto depois da aprovacao o emissor contesta a compra: o pagamento
       * nasce com `disputeScheduledAt` e o `DisputeJob` abre a Disputa quando
       * vence (ADR 0015). Ausente nos cartoes que so aprovam.
       */
      disputeAfterMs?: number;
    }
  | { approved: false; declineReason: CardDeclineReason };

/** O cartao que contesta abre a Disputa 2 minutos depois de aprovar. */
export const SCHEDULED_DISPUTE_DELAY_MS = 2 * 60 * 1000;

export interface TestCard {
  number: string;
  brand: CardBrand;
  outcome: TestCardOutcome;
}

export const TEST_CARDS: readonly TestCard[] = Object.freeze([
  { number: '4242424242424242', brand: CardBrand.VISA, outcome: { approved: true } },
  { number: '5555555555554444', brand: CardBrand.MASTERCARD, outcome: { approved: true } },
  {
    number: '4000000000000259',
    brand: CardBrand.VISA,
    outcome: { approved: true, disputeAfterMs: SCHEDULED_DISPUTE_DELAY_MS },
  },
  {
    number: '4000000000009995',
    brand: CardBrand.VISA,
    outcome: { approved: false, declineReason: 'insufficient_funds' },
  },
  {
    number: '4000000000009979',
    brand: CardBrand.VISA,
    outcome: { approved: false, declineReason: 'stolen_card' },
  },
  {
    number: '4000000000000127',
    brand: CardBrand.VISA,
    outcome: { approved: false, declineReason: 'incorrect_cvc' },
  },
  {
    number: '4000000000000069',
    brand: CardBrand.VISA,
    outcome: { approved: false, declineReason: 'expired_card' },
  },
  {
    number: '4000000000000002',
    brand: CardBrand.VISA,
    outcome: { approved: false, declineReason: 'generic_decline' },
  },
] satisfies TestCard[]);

export function findTestCard(number: string): TestCard | undefined {
  return TEST_CARDS.find((card) => card.number === number);
}
