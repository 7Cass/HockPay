import { releaseAmounts } from '../../domain/policies/release-amount.policy';
import { releaseDayEnd } from '../../domain/policies/release-date.policy';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';

/** The next Liberacao of a store in one environment. */
export interface NextRelease {
  /** The earliest expected date. It may be overdue, waiting for the job. */
  at: Date;
  /** The net of every payment released on that Brasilia day, in cents. */
  amount: number;
}

export type NextReleaseReader = Pick<
  IPaymentRepository,
  'findEarliestExpectedRelease' | 'sumConfirmedReleasingBefore'
>;

/**
 * The one definition of `nextRelease`, for the balance and the dashboard
 * overview. Null when there is nothing to release.
 */
export async function findNextRelease(
  payments: NextReleaseReader,
  storeId: string,
  environment: Environment,
): Promise<NextRelease | null> {
  const earliest = await payments.findEarliestExpectedRelease(storeId, environment);
  if (!earliest) return null;

  // The date is read again with the sum: the job may have released the earliest
  // one in between, and `at` and `amount` must speak of the same payments.
  const day = await payments.sumConfirmedReleasingBefore(
    storeId,
    environment,
    releaseDayEnd(earliest, new Date()),
  );
  return day && { at: day.earliest, amount: releaseAmounts(day).netAmount };
}
