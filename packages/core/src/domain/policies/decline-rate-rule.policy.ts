import { HOUR_MS, RiskEvaluation, ceilDiv, evaluateRisk } from './risk-rule.policy';

/**
 * The decline rate rule of the risk engine, pure.
 *
 * A store raises a decline rate Suspicion when the share of its LIVE card
 * attempts declined in the window reaches `max(k x historical decline rate,
 * floor)`. It looks for card testing: someone with access to a LIVE store
 * trying number after number to find the ones that pass, many Recusas and few
 * approvals. An attempt is a LIVE card created in the window, in any status; a
 * Recusa is one of them in FAILED, of any reason and from any origin. Pix never
 * counts: a Pix that fails or expires says something about the merchant or the
 * buyer, not about a card.
 *
 * Basis points (docs/adr/0014): the whole evidence row is a rate times
 * 10.000, so 7 Recusas in 10 attempts are 7000.
 *
 * The first type that does not fit the bare mold of docs/adr/0012: a rate
 * says nothing without how many attempts it came from (1 in 1 is already
 * 100%). So there is a minimum sample before the mold, in the window and in
 * the history, and the sweep keeps the window's sample in the evidence.
 */

/** The window looks back one hour from now. */
export const DECLINE_RATE_WINDOW_MS = HOUR_MS;

/** History used for the store's rate: the 30 days before the window. */
export const DECLINE_RATE_HISTORY_DAYS = 30;

/** How many times its own decline rate a store must reach to raise. */
export const DECLINE_RATE_AVERAGE_MULTIPLIER = 2;

/** The unit of the evidence: basis points, 10.000 is 100%. */
export const DECLINE_RATE_UNIT = 10_000;

/** 50%, in basis points. A store with no history, or a thin one, needs half. */
export const DECLINE_RATE_FLOOR = 5_000;

/**
 * The fewest attempts a rate is judged on, in the window and in the history.
 * Under it the window raises nothing, whatever the rate, and the history
 * rate counts as 0, so the floor rules.
 */
export const DECLINE_RATE_MIN_SAMPLE = 10;

/** Attempts and Recusas of LIVE cards over a period. */
export interface CardAttemptCount {
  attempts: number;
  declined: number;
}

/**
 * Apply the rule: with at least 10 attempts in the window, fire when
 * `floor(10000 x declined / attempts) >= max(ceil(2 x 10000 x historyDeclined
 * / historyAttempts), 5000)`.
 *
 * `null` when the window has fewer than 10 attempts: the sample is too small
 * to judge. `storeAverage` is what the desk reads, the history rate rounded
 * down; the threshold comes from the unrounded rate. A store that lives above
 * 50% of Recusas has a threshold above 10.000 and never raises: that much is
 * its normal.
 */
export function evaluateDeclineRate(input: {
  window: CardAttemptCount;
  history: CardAttemptCount;
}): RiskEvaluation | null {
  if (input.window.attempts < DECLINE_RATE_MIN_SAMPLE) return null;

  const hasHistory = input.history.attempts >= DECLINE_RATE_MIN_SAMPLE;
  const historyDeclined = DECLINE_RATE_UNIT * input.history.declined;
  return evaluateRisk({
    measure: Math.floor((DECLINE_RATE_UNIT * input.window.declined) / input.window.attempts),
    storeAverage: hasHistory ? Math.floor(historyDeclined / input.history.attempts) : 0,
    averageTerm: hasHistory
      ? ceilDiv(DECLINE_RATE_AVERAGE_MULTIPLIER * historyDeclined, input.history.attempts)
      : 0,
    floor: DECLINE_RATE_FLOOR,
  });
}
