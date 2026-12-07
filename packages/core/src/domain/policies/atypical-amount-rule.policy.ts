import { HOUR_MS, RiskEvaluation, ceilDiv, evaluateRisk } from './risk-rule.policy';

/**
 * The atypical amount rule of the risk engine, pure.
 *
 * A store raises an atypical amount Suspicion when the largest LIVE payment
 * paid in the window reaches `max(k x average ticket, floor)`. The average
 * ticket is the sum over the count of the LIVE payments paid in the history,
 * by `paidAt` and not by status, like volume. The documented recipe is one Pix
 * of R$ 3.000 confirmed in a store with no history. Cents.
 */

/** The window looks back one hour from now. */
export const ATYPICAL_AMOUNT_WINDOW_MS = HOUR_MS;

/** History used for the average ticket: the 30 days before the window. */
export const ATYPICAL_AMOUNT_HISTORY_DAYS = 30;

/** How many times its own average ticket one payment must be to raise. */
export const ATYPICAL_AMOUNT_AVERAGE_MULTIPLIER = 10;

/**
 * R$ 3.000, in cents. Keeps the first Pix of a store with no history, or a
 * thin one, from raising.
 */
export const ATYPICAL_AMOUNT_FLOOR_CENTS = 300_000;

/**
 * Apply the rule: fire when the largest payment of the window reaches
 * `max(ceil(k x historyTotal / historyCount), floor)`.
 *
 * With no history the average ticket is 0 and the floor rules. `storeAverage`
 * is the average ticket rounded down to the cent, what the desk reads; the
 * threshold comes from the unrounded one.
 */
export function evaluateAtypicalAmount(input: {
  /** The largest LIVE amount paid in the window, 0 if none. */
  measure: number;
  historyTotal: number;
  historyCount: number;
}): RiskEvaluation {
  const { historyTotal, historyCount } = input;
  const average =
    historyCount > 0
      ? {
          storeAverage: Math.floor(historyTotal / historyCount),
          averageTerm: ceilDiv(ATYPICAL_AMOUNT_AVERAGE_MULTIPLIER * historyTotal, historyCount),
        }
      : { storeAverage: 0, averageTerm: 0 };

  return evaluateRisk({
    measure: input.measure,
    ...average,
    floor: ATYPICAL_AMOUNT_FLOOR_CENTS,
  });
}
