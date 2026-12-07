import { DAY_MS, RiskEvaluation, ceilDiv, evaluateRisk } from './risk-rule.policy';

/**
 * The rapid payments rule of the risk engine, pure.
 *
 * A store raises a rapid payments Suspicion when the LIVE payments it created
 * in the window, in any status, reach `max(k x average per 10 minutes, floor)`.
 * It counts by `createdAt`, not by `paidAt`: a burst of charges that is never
 * paid is exactly what it looks for. The documented recipe is 20 Pix created
 * and not confirmed in a store with no history.
 *
 * Hundredths of a payment (docs/adr/0012): the whole evidence row is a count
 * times 100, so an average under one payment per window is not stored as 0.
 * A measure of 2000 is 20 payments.
 */

/** The window looks back ten minutes from now. */
export const RAPID_PAYMENTS_WINDOW_MS = 10 * 60 * 1000;

/** History used for the store's average: the 30 days before the window. */
export const RAPID_PAYMENTS_HISTORY_DAYS = 30;

/** Ten-minute slots in the history (4.320), the divisor of the average. */
export const RAPID_PAYMENTS_HISTORY_SLOTS =
  (RAPID_PAYMENTS_HISTORY_DAYS * DAY_MS) / RAPID_PAYMENTS_WINDOW_MS;

/** How many times its own average per 10 minutes a store must create to raise. */
export const RAPID_PAYMENTS_AVERAGE_MULTIPLIER = 5;

/** The unit of the evidence: hundredths of a payment. */
export const RAPID_PAYMENTS_UNIT = 100;

/**
 * 20 payments, in hundredths. Keeps a store with no history, or a thin one,
 * from raising on a handful of charges.
 */
export const RAPID_PAYMENTS_FLOOR = 20 * RAPID_PAYMENTS_UNIT;

/**
 * Apply the rule: fire when `100 x windowCount >= max(ceil(5 x 100 x
 * historyCount / 4320), 2000)`.
 *
 * `storeAverage` is what the desk reads, `floor(100 x historyCount / 4320)`:
 * an average of 0,69 payment per 10 minutes is stored as 69. The threshold
 * comes from the unrounded average.
 */
export function evaluateRapidPayments(input: {
  /** LIVE payments created in the window, in any status. */
  windowCount: number;
  /** LIVE payments created in the history, in any status. */
  historyCount: number;
}): RiskEvaluation {
  const history = RAPID_PAYMENTS_UNIT * input.historyCount;
  return evaluateRisk({
    measure: RAPID_PAYMENTS_UNIT * input.windowCount,
    storeAverage: Math.floor(history / RAPID_PAYMENTS_HISTORY_SLOTS),
    averageTerm: ceilDiv(RAPID_PAYMENTS_AVERAGE_MULTIPLIER * history, RAPID_PAYMENTS_HISTORY_SLOTS),
    floor: RAPID_PAYMENTS_FLOOR,
  });
}
