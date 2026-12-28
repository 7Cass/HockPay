/**
 * When the money of a confirmed payment is expected to be released, pure
 * (ADR 0016).
 *
 * The Prazo de liberacao counts calendar days in Brasilia: a payment confirmed
 * on Monday with 1 day is released at the turn to Tuesday, whatever the hour of
 * the sale. With 0 days it is the confirmation itself.
 *
 * The time zone is spelled here and never comes from the process: the server,
 * the CI and a developer's machine must agree on the date.
 */

/** The calendar the Prazo de liberacao counts in. */
export const RELEASE_TIME_ZONE = 'America/Sao_Paulo';

const zonedClock = new Intl.DateTimeFormat('en-US', {
  timeZone: RELEASE_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

export function expectedReleaseDate(confirmedAt: Date, releaseDays: number): Date {
  if (releaseDays === 0) {
    return new Date(confirmedAt);
  }

  const { year, month, day } = zonedParts(confirmedAt);
  // Date.UTC carries the overflow of the day into the month and the year.
  const midnight = Date.UTC(year, month - 1, day + releaseDays);

  // The offset is read at the release day, not at the confirmation: today
  // Brasilia is fixed at -03:00, but daylight saving time has existed there.
  return new Date(midnight - zoneOffsetMs(new Date(midnight)));
}

/**
 * The end, exclusive, of the Brasilia day a release falls on. A date already
 * overdue only waits for the next run of the job, so it counts as today.
 */
export function releaseDayEnd(at: Date, now: Date): Date {
  return expectedReleaseDate(at > now ? at : now, 1);
}

/** How far the zone is from UTC at an instant: -3h in Brasilia. */
function zoneOffsetMs(instant: Date): number {
  const { year, month, day, hour, minute, second } = zonedParts(instant);
  return Date.UTC(year, month - 1, day, hour, minute, second) - instant.getTime();
}

type ZonedParts = Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;

function zonedParts(instant: Date): ZonedParts {
  const parts = Object.fromEntries(
    zonedClock.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  return parts as ZonedParts;
}
