import { TEST_CARDS, TestCard } from './test-cards';

/**
 * A regra da Taxa de Recusa, como o motor de risco a aplica numa loja sem
 * história (docs/adr/0014). `product-rules.spec.ts` confere os dois números com
 * o core.
 */

/** Com menos tentativas que isso na última hora, o motor não julga. */
export const MIN_SAMPLE = 10;

/** A parte recusada que levanta a Suspeita, em por cento. */
export const THRESHOLD = 50;

/** Uma hora de teste de cartão numa loja, na ordem em que os cartões chegaram. */
export const ATTEMPTS: readonly TestCard[] = [
  '9995',
  '0002',
  '4242',
  '9979',
  '0127',
  '4444',
  '0069',
  '9995',
  '4242',
  '0002',
].map(cardEnding);

export function declinedIn(attempts: readonly TestCard[]): number {
  return attempts.filter((card) => card.failedReason).length;
}

/** A Taxa de Recusa em por cento, ou `null` enquanto faltar tentativa para julgar. */
export function declineRate(attempts: readonly TestCard[]): number | null {
  if (attempts.length < MIN_SAMPLE) return null;
  return Math.floor((100 * declinedIn(attempts)) / attempts.length);
}

function cardEnding(tail: string): TestCard {
  const card = TEST_CARDS.find(({ number }) => number.endsWith(tail));
  if (!card) throw new Error(`nao ha Cartao de teste com final ${tail}`);
  return card;
}
