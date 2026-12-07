import { HOUR_MS, RiskEvaluation, ceilDiv, evaluateRisk } from './risk-rule.policy';

/**
 * The volume rule of the risk engine, pure.
 *
 * A store raises a volume Suspicion when the LIVE amount paid in the window
 * reaches `max(k x hourly average, floor)`. The rule is didactic on purpose:
 * anyone can trigger it with the simulation API (5 Pix of R$ 1.000 in an hour
 * hit the floor), and that recipe is what `smoke:operator` runs. Cents.
 */

/** The window looks back one hour from now. */
export const VOLUME_WINDOW_MS = HOUR_MS;

/** History used for the store's average: the 30 days before the window. */
export const VOLUME_HISTORY_DAYS = 30;

/** Hours in the history, the divisor of the hourly average. */
export const VOLUME_HISTORY_HOURS = VOLUME_HISTORY_DAYS * 24;

/** How many times its own hourly average a store must move to raise. */
export const VOLUME_AVERAGE_MULTIPLIER = 5;

/**
 * R$ 5.000, in cents. Keeps a store with no history, or a thin one, from
 * raising on every Pix.
 */
export const VOLUME_FLOOR_CENTS = 500_000;

/**
 * Apply the rule: fire when `measure >= max(ceil(k x historyTotal / 720), floor)`.
 *
 * `storeAverage` is what the desk reads, the hourly average rounded down to
 * the cent; it is not what the threshold is computed from, so `k x
 * storeAverage` may sit a few cents under a `STORE_AVERAGE` threshold.
 */
export function evaluateVolume(input: { measure: number; historyTotal: number }): RiskEvaluation {
  return evaluateRisk({
    measure: input.measure,
    storeAverage: Math.floor(input.historyTotal / VOLUME_HISTORY_HOURS),
    averageTerm: ceilDiv(VOLUME_AVERAGE_MULTIPLIER * input.historyTotal, VOLUME_HISTORY_HOURS),
    floor: VOLUME_FLOOR_CENTS,
  });
}
