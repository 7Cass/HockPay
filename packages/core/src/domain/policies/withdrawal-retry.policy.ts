/**
 * What to do with a withdrawal whose payout attempt failed, pure.
 *
 * `processingAttempts` already counts the attempt that just failed: the claim
 * (or `markProcessing`) bumps it before the payout runs. The third failed
 * attempt is final: the withdrawal fails and the blocked amount goes back to
 * available. Before that, the withdrawal goes back to the queue with a growing
 * delay.
 */

/** How many payout attempts a withdrawal gets before it fails. */
export const WITHDRAWAL_MAX_PROCESSING_ATTEMPTS = 3;

/**
 * Delay before the next attempt, by the attempt that failed (1st, 2nd, 3rd+).
 * With three attempts the last step is never reached; it stays as the ceiling
 * should the attempt count grow.
 */
export const WITHDRAWAL_RETRY_DELAYS_SECONDS = [30, 120, 300] as const;

export type WithdrawalRetryDecision = { action: 'fail' } | { action: 'retry'; nextProcessAt: Date };

export function decideWithdrawalRetry(input: {
  /** Attempts made so far, including the one that just failed. */
  processingAttempts: number;
  now: Date;
}): WithdrawalRetryDecision {
  if (input.processingAttempts >= WITHDRAWAL_MAX_PROCESSING_ATTEMPTS) {
    return { action: 'fail' };
  }

  const delays = WITHDRAWAL_RETRY_DELAYS_SECONDS;
  const index = Math.min(Math.max(input.processingAttempts - 1, 0), delays.length - 1);
  return {
    action: 'retry',
    nextProcessAt: new Date(input.now.getTime() + delays[index] * 1000),
  };
}
