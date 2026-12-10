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
