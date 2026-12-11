import {
  createIdempotencyFingerprint,
  generateIdempotencyCacheKey,
} from './idempotency-fingerprint';

describe('createIdempotencyFingerprint', () => {
  it('uses a canonical body hash independent from object key order', () => {
    const first = createIdempotencyFingerprint({
      method: 'post',
      path: '/api/v1/payments',
      body: {
        amount: 1000,
        customer: {
          name: 'Customer',
          document: '12345678901',
        },
        metadata: {
          source: 'raw-body',
          run: 1,
        },
      },
    });

    const second = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/payments',
      body: {
        metadata: {
          run: 1,
          source: 'raw-body',
        },
        customer: {
          document: '12345678901',
          name: 'Customer',
        },
        amount: 1000,
      },
    });

    expect(first).toEqual(second);
  });

  it('omits undefined fields so raw and DTO-shaped bodies can match', () => {
    const raw = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/payments',
      body: {
        amount: 1000,
        customer: {
          document: '12345678901',
        },
      },
    });

    const dtoShaped = createIdempotencyFingerprint({
      method: 'POST',
      path: '/api/v1/payments',
      body: {
        amount: 1000,
        externalId: undefined,
        customer: {
          document: '12345678901',
          email: undefined,
        },
      },
    });

    expect(dtoShaped.requestHash).toBe(raw.requestHash);
  });

  describe('with a card in the body', () => {
    const card = {
      number: '4242424242424242',
      expMonth: 12,
      expYear: 2030,
      cvc: '123',
      holderName: 'ANA RIBEIRO',
    };
    const fingerprintOf = (body: unknown) =>
      createIdempotencyFingerprint({
        method: 'POST',
        path: '/api/v1/payments',
        body,
      }).requestHash;

    it('hashes a redacted card: the same card with another CVV is the same request', () => {
      expect(
        fingerprintOf({ amount: 1000, card: { ...card, cvc: '999' } }),
      ).toBe(fingerprintOf({ amount: 1000, card }));
    });

    it('does not hash the middle digits of the card number', () => {
      // Only what may be shown of a card (first 6 and last 4 digits) enters
      // the hash, so two numbers that differ only in between hash the same.
      expect(
        fingerprintOf({
          amount: 1000,
          card: { ...card, number: '4242429999994242' },
        }),
      ).toBe(fingerprintOf({ amount: 1000, card }));
    });

    it.each([
      ['another test card', { number: '5555555555554444' }],
      ['another expiry', { expMonth: 11 }],
      ['another holder', { holderName: 'BRUNO' }],
    ])('still tells %s apart', (_label, change) => {
      expect(
        fingerprintOf({ amount: 1000, card: { ...card, ...change } }),
      ).not.toBe(fingerprintOf({ amount: 1000, card }));
    });

    // Lista do que entra, nunca do que sai: um campo que o cartao nao tem
    // (um `cvv`, um `pan`) carrega um segredo que ninguem previu. A API o
    // recusa com 422, mas o fingerprint ja foi calculado do body cru.
    it.each([
      ['a cvv', { cvv: '123' }],
      ['a full number under another name', { pan: '4242424242424242' }],
      ['a number as the field name', { '4242424242424242': true }],
    ])('leaves %s outside the card fields out of the hash', (_label, extra) => {
      expect(fingerprintOf({ amount: 1000, card: { ...card, ...extra } })).toBe(
        fingerprintOf({ amount: 1000, card }),
      );
    });

    it('hashes nothing nested inside a card field', () => {
      expect(
        fingerprintOf({
          amount: 1000,
          card: { ...card, holderName: { cvv: '123' } },
        }),
      ).toBe(
        fingerprintOf({
          amount: 1000,
          card: { ...card, holderName: { cvv: '999' } },
        }),
      );
    });

    it('hashes nothing of a card that is not an object', () => {
      expect(fingerprintOf({ amount: 1000, card: '4242424242424242' })).toBe(
        fingerprintOf({ amount: 1000, card: '5555555555554444' }),
      );
    });

    it('still tells another amount apart', () => {
      expect(fingerprintOf({ amount: 2000, card })).not.toBe(
        fingerprintOf({ amount: 1000, card }),
      );
    });
  });

  it('isolates Redis cache keys by environment', () => {
    expect(generateIdempotencyCacheKey('idem-1', 'store-1', 'TEST')).not.toBe(
      generateIdempotencyCacheKey('idem-1', 'store-1', 'LIVE'),
    );
  });
});
