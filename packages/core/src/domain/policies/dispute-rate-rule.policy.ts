import { DAY_MS, RiskEvaluation, evaluateRisk } from './risk-rule.policy';

/**
 * The dispute rate rule of the risk engine (Indice de Disputa), pure.
 *
 * A store raises a dispute rate Suspicion when its LIVE Disputas opened in the
 * window, over its LIVE cards approved in the last 30 days, reach the floor. A
 * Disputa counts on the day it opened and not on the day of the sale, whatever
 * its outcome: winning it does not undo the contestation.
 *
 * Basis points, like the decline rate: 3 Disputas over 10 sales are 3000.
 *
 * It leaves the mold of docs/adr/0012 on three points (docs/adr/0017). The
 * store average never raises the threshold, or the most contested store would
 * be the hardest to flag. The cut of the last Suspicion applies to the
 * Disputas and not to the sales, which are always the 30 whole days. And the
 * minimum sample is of Disputas, not of sales: a store that sold, withdrew and
 * vanished gets its Disputas with no sale in the period.
 */

/** The window looks back 30 days from now. */
export const DISPUTE_RATE_WINDOW_MS = 30 * DAY_MS;

/** History used for the store's own rate: the 30 days before the window. */
export const DISPUTE_RATE_HISTORY_DAYS = 30;

/** The unit of the evidence, basis points, and the ceiling: 10.000 is 100%. */
export const DISPUTE_RATE_UNIT = 10_000;

/** 1,5%, in basis points. The whole threshold, whatever the store average. */
export const DISPUTE_RATE_FLOOR = 150;

/** The fewest Disputas in the window that raise anything, whatever the rate. */
export const DISPUTE_RATE_MIN_DISPUTES = 3;

/** Disputas opened and cards approved, LIVE, over a period. */
export interface DisputeCount {
  disputes: number;
  sales: number;
}

/**
 * Apply the rule: with at least 3 Disputas in the window, fire when
 * `min(floor(10000 x disputes / sales), 10000) >= 150`. No sales is 10000.
 *
 * `null` when the window has fewer than 3 Disputas: too few to judge.
 * `storeAverage` is the same rate over the history, for the desk to read; it
 * has no minimum sample and does not enter the threshold.
 */
export function evaluateDisputeRate(input: {
  window: DisputeCount;
  history: DisputeCount;
}): RiskEvaluation | null {
  if (input.window.disputes < DISPUTE_RATE_MIN_DISPUTES) return null;

  return evaluateRisk({
    measure: disputeRate(input.window),
    storeAverage: disputeRate(input.history),
    averageTerm: 0,
    floor: DISPUTE_RATE_FLOOR,
  });
}

/** The rate in basis points. More Disputas than sales, or no sales, is 100%. */
function disputeRate({ disputes, sales }: DisputeCount): number {
  if (disputes === 0) return 0;
  if (sales === 0) return DISPUTE_RATE_UNIT;
  return Math.min(Math.floor((DISPUTE_RATE_UNIT * disputes) / sales), DISPUTE_RATE_UNIT);
}
