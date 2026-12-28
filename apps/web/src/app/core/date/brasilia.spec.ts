import { brasiliaDate } from './brasilia';

describe('brasiliaDate', () => {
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
});
