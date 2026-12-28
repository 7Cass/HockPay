import { afterEach, describe, expect, it } from 'vitest';
import { expectedReleaseDate, releaseDayEnd } from './release-date.policy';

/**
 * The date table of spec #69, written in Brasilia time with the -03:00 spelled
 * out. 2026-12-28 is a Monday.
 */
const DATE_TABLE = [
  ['2026-12-28T10:00:00.000-03:00', 0, '2026-12-28T10:00:00.000-03:00'],
  ['2026-12-28T10:00:00.000-03:00', 1, '2026-12-29T00:00:00.000-03:00'],
  ['2026-12-28T23:30:00.000-03:00', 1, '2026-12-29T00:00:00.000-03:00'],
  ['2026-12-28T10:00:00.000-03:00', 2, '2026-12-30T00:00:00.000-03:00'],
  ['2026-12-28T10:00:00.000-03:00', 30, '2027-01-27T00:00:00.000-03:00'],
] as const;

describe('expectedReleaseDate', () => {
  const processZone = process.env.TZ;

  afterEach(() => {
    if (processZone === undefined) delete process.env.TZ;
    else process.env.TZ = processZone;
  });

  describe.each(['UTC', 'America/Sao_Paulo', 'America/Los_Angeles', 'Asia/Tokyo'])(
    'with the process in %s',
    (timeZone) => {
      it.each(DATE_TABLE)('confirmed at %s with %i days: %s', (confirmedAt, days, expected) => {
        process.env.TZ = timeZone;
        // Guards the test itself: without the switch it would prove nothing.
        expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone);

        expect(expectedReleaseDate(new Date(confirmedAt), days)).toEqual(new Date(expected));
      });
    },
  );

  it('counts from the day in Brasilia when it is already the next day in UTC', () => {
    // 28/12 22:00 in Brasilia.
    expect(expectedReleaseDate(new Date('2026-12-29T01:00:00.000Z'), 1)).toEqual(
      new Date('2026-12-29T03:00:00.000Z'),
    );
  });

  it('crosses the end of February', () => {
    expect(expectedReleaseDate(new Date('2028-02-28T12:00:00.000Z'), 1)).toEqual(
      new Date('2028-02-29T03:00:00.000Z'),
    );
  });

  it('is never later than the full 24-hour days of the old rule', () => {
    for (let hour = 0; hour < 24; hour++) {
      const confirmedAt = new Date(Date.UTC(2026, 11, 28, hour, 59, 59, 999));
      for (const days of [0, 1, 2, 30, 90]) {
        const oldRule = confirmedAt.getTime() + days * 24 * 60 * 60 * 1000;
        expect(expectedReleaseDate(confirmedAt, days).getTime()).toBeLessThanOrEqual(oldRule);
      }
    }
  });
});

describe('releaseDayEnd', () => {
  const now = new Date('2026-12-28T22:00:00.000-03:00');

  it.each([
    ['a later day', '2026-12-30T00:00:00.000-03:00', '2026-12-31T00:00:00.000-03:00'],
    ['today', '2026-12-28T23:59:59.999-03:00', '2026-12-29T00:00:00.000-03:00'],
    [
      'overdue, which counts as today',
      '2026-12-20T00:00:00.000-03:00',
      '2026-12-29T00:00:00.000-03:00',
    ],
  ])('%s', (_label, at, expected) => {
    expect(releaseDayEnd(new Date(at), now)).toEqual(new Date(expected));
  });
});
