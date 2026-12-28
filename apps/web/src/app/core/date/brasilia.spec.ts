import { brasiliaDate, brasiliaDayMonth, isBrasiliaTodayOrPast } from './brasilia';

describe('o dia de Brasília', () => {
  const zone = process.env['TZ'];

  /** Põe o navegador do teste em outro fuso. */
  function browserIn(timeZone: string) {
    process.env['TZ'] = timeZone;
    // Guarda contra o próprio teste: sem a troca valer, ele passaria à toa.
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone);
  }

  afterEach(() => {
    if (zone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = zone;
  });

  it('writes the turn of the day in Brasilia, even where it is still the day before', () => {
    for (const timeZone of ['America/Manaus', 'America/Los_Angeles']) {
      browserIn(timeZone);

      expect(new Date('2026-12-30T03:00:00.000Z').getDate()).toBe(29);
      expect(brasiliaDate('2026-12-30T03:00:00.000Z')).toBe('30/12/26');
    }
  });

  it('does not run ahead where it is already the next day', () => {
    browserIn('Asia/Tokyo');

    expect(new Date('2026-12-30T02:59:59.000Z').getDate()).toBe(30);
    expect(brasiliaDate('2026-12-30T02:59:59.000Z')).toBe('29/12/26');
  });

  it('reads a Date as it reads the text of the API', () => {
    expect(brasiliaDate(new Date('2027-01-27T03:00:00.000Z'))).toBe('27/01/27');
  });

  it('has nothing to write without a date', () => {
    expect(brasiliaDate()).toBeNull();
    expect(brasiliaDate(null)).toBeNull();
    expect(brasiliaDate('')).toBeNull();
    expect(brasiliaDate('amanhã')).toBeNull();
  });

  it('writes the day and the month, in Brasilia and without the year', () => {
    for (const timeZone of ['America/Manaus', 'Asia/Tokyo']) {
      browserIn(timeZone);

      expect(brasiliaDayMonth('2026-12-30T03:00:00.000Z')).toBe('30/12');
      expect(brasiliaDayMonth('2026-12-30T02:59:59.000Z')).toBe('29/12');
    }
    expect(brasiliaDayMonth(null)).toBeNull();
    expect(brasiliaDayMonth('amanhã')).toBeNull();
  });

  describe('whether the day has come', () => {
    const at = '2026-12-30T03:00:00.000Z';

    it.each(['UTC', 'America/Manaus', 'Asia/Tokyo'])(
      'turns at midnight in Brasilia, in a browser in %s',
      (timeZone) => {
        browserIn(timeZone);

        // 02:59Z já é 30/12 em UTC e em Tóquio, e ainda é 29/12 em Brasília.
        expect(isBrasiliaTodayOrPast(at, new Date('2026-12-30T02:59:59.000Z'))).toBe(false);
        // 03:00Z é 30/12 em Brasília, e ainda é 29/12 em Manaus.
        expect(isBrasiliaTodayOrPast(at, new Date(at))).toBe(true);
      },
    );

    it('counts any hour of today, later ones too, and the days before', () => {
      const now = new Date('2026-12-30T12:00:00.000Z');

      expect(isBrasiliaTodayOrPast('2026-12-31T02:59:59.000Z', now)).toBe(true);
      expect(isBrasiliaTodayOrPast('2026-12-31T03:00:00.000Z', now)).toBe(false);
      expect(isBrasiliaTodayOrPast('2026-12-28T03:00:00.000Z', now)).toBe(true);
    });

    it('compares across the turn of the year', () => {
      const now = new Date('2026-12-30T12:00:00.000Z');

      expect(isBrasiliaTodayOrPast('2027-01-02T03:00:00.000Z', now)).toBe(false);
      expect(isBrasiliaTodayOrPast(now, new Date('2027-01-02T03:00:00.000Z'))).toBe(true);
    });
  });
});
