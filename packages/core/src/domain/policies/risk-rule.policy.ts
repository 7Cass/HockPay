import { SUSPICION_REFERENCE, SuspicionReference } from '../entities/suspicion.entity';

/**
 * The mold every type of Suspicion follows (docs/adr/0012), pure.
 *
 * The measure of a window is compared with `max(k x store average, floor)`.
 * Each type has its own module with its constants (window, history, k, floor)
 * and its own unit -- cents for volume and atypical amount, hundredths of a
 * payment for rapid payments -- and computes two
 * numbers from its history: the store average the desk reads, rounded down,
 * and the average term, `ceil(k x unrounded average)`. This module does the
 * rest, the same way for every type.
 */

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

export interface RiskWindow {
  start: Date;
  end: Date;
}

/**
 * The window a sweep looks at for one type.
 *
 * It starts at the later of `now - windowMs` and the end of the store's last
 * Suspicion of the same type, in any state: what that type already judged is
 * not counted again, and what came while it was open is not left unjudged.
 * Another type's Suspicion does not move this cut (docs/adr/0012).
 */
export function riskWindow(now: Date, windowMs: number, lastWindowEnd?: Date): RiskWindow {
  const windowAgo = now.getTime() - windowMs;
  const start = lastWindowEnd ? Math.max(windowAgo, lastWindowEnd.getTime()) : windowAgo;
  return { start: new Date(start), end: now };
}

/** The `days` right before the window starts, the history of a store average. */
export function riskHistoryRange(window: RiskWindow, days: number): { from: Date; to: Date } {
  return {
    from: new Date(window.start.getTime() - days * DAY_MS),
    to: window.start,
  };
}

export interface RiskEvaluation {
  fires: boolean;
  measure: number;
  storeAverage: number;
  floor: number;
  threshold: number;
  reference: SuspicionReference;
}

/**
 * Apply the mold: fire when `measure >= max(averageTerm, floor)`.
 *
 * Everything is an integer in the unit of the type, so the comparison is
 * exact: `averageTerm` is already the smallest whole unit at or above `k x`
 * the unrounded average, and "measure >= stored threshold" is the rule
 * itself. The reference is the term that won; on a tie, the floor.
 */
export function evaluateRisk(input: {
  measure: number;
  storeAverage: number;
  averageTerm: number;
  floor: number;
}): RiskEvaluation {
  const reference =
    input.averageTerm > input.floor ? SUSPICION_REFERENCE.STORE_AVERAGE : SUSPICION_REFERENCE.FLOOR;
  const threshold = Math.max(input.averageTerm, input.floor);

  return {
    fires: input.measure >= threshold,
    measure: input.measure,
    storeAverage: input.storeAverage,
    floor: input.floor,
    threshold,
    reference,
  };
}

/** `ceil(numerator / denominator)` for non-negative integers, without floats. */
export function ceilDiv(numerator: number, denominator: number): number {
  return Math.floor((numerator + denominator - 1) / denominator);
}
