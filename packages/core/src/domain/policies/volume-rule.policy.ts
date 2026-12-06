import { SUSPICION_REFERENCE, SuspicionReference } from '../entities/suspicion.entity';

/**
 * The volume rule of the risk engine, pure.
 *
 * A store raises a volume Suspicion when the LIVE amount paid in the window
 * reaches `max(k x hourly average, floor)`. The rule is didactic on purpose:
 * anyone can trigger it with the simulation API (5 Pix of R$ 1.000 in an hour
 * hit the floor), and that recipe is what `smoke:operator` runs.
 */

const HOUR_MS = 60 * 60 * 1000;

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

export interface VolumeWindow {
  start: Date;
  end: Date;
}

/**
 * The window a sweep looks at.
 *
 * It starts at the later of `now - 1h` and the end of the store's last volume
 * Suspicion, in any state: what was already judged is not counted again, and
 * what came while it was open is not left unjudged.
 */
export function volumeWindow(now: Date, lastWindowEnd?: Date): VolumeWindow {
  const hourAgo = now.getTime() - VOLUME_WINDOW_MS;
  const start = lastWindowEnd ? Math.max(hourAgo, lastWindowEnd.getTime()) : hourAgo;
  return { start: new Date(start), end: now };
}

/** The 30 days right before the window starts. */
export function volumeHistoryRange(window: VolumeWindow): { from: Date; to: Date } {
  return {
    from: new Date(window.start.getTime() - VOLUME_HISTORY_HOURS * HOUR_MS),
    to: window.start,
  };
}

export interface VolumeVerdict {
  fires: boolean;
  measure: number;
  storeAverage: number;
  floor: number;
  threshold: number;
  reference: SuspicionReference;
}

/**
 * Apply the rule. Amounts are integer cents; the average is rounded down so
 * that `threshold = max(k x storeAverage, floor)` holds on the numbers the
 * desk reads. The reference is the term that won; on a tie, the floor.
 */
export function evaluateVolume(input: { measure: number; historyTotal: number }): VolumeVerdict {
  const storeAverage = Math.floor(input.historyTotal / VOLUME_HISTORY_HOURS);
  const averageTerm = VOLUME_AVERAGE_MULTIPLIER * storeAverage;
  const reference =
    averageTerm > VOLUME_FLOOR_CENTS
      ? SUSPICION_REFERENCE.STORE_AVERAGE
      : SUSPICION_REFERENCE.FLOOR;
  const threshold = Math.max(averageTerm, VOLUME_FLOOR_CENTS);

  return {
    fires: input.measure >= threshold,
    measure: input.measure,
    storeAverage,
    floor: VOLUME_FLOOR_CENTS,
    threshold,
    reference,
  };
}
