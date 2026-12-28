import { describe, expect, it } from 'vitest';
import { Store } from './store.entity';
import { StoreLiveStatus } from '../value-objects/store-live-status.vo';
import { InvalidCommercialTermsError } from '../errors/invalid-commercial-terms.error';
import { PaymentMethod } from './payment.entity';
import {
  COMMERCIAL_TERMS_METHODS,
  CommercialTerms,
  MethodTerms,
} from '../value-objects/commercial-terms.vo';
import { sameTerms } from '../value-objects/commercial-terms.test-support';

const NEGOTIATED: CommercialTerms = {
  PIX: { feePercent: 0.99, feeFixed: 5, releaseDays: 1 },
  CREDIT_CARD: { feePercent: 2.9, feeFixed: 39, releaseDays: 14 },
};

function storeWithDefaults(): Store {
  return Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Ateliê Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus: StoreLiveStatus.NOT_REQUESTED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

describe('Store commercial terms', () => {
  it('is born with the table of a real gateway, a line for each method', () => {
    const store = Store.create({
      merchantId: 'merchant-1',
      name: 'Ateliê Corvo',
      slug: 'atelie-corvo',
    });

    expect(store.commercialTerms()).toEqual({
      PIX: { feePercent: 1.19, feeFixed: 0, releaseDays: 2 },
      CREDIT_CARD: { feePercent: 3.99, feeFixed: 39, releaseDays: 30 },
    });
  });

  it('moves the whole condition together, each method with its own line', () => {
    const store = storeWithDefaults();

    store.updateCommercialTerms(NEGOTIATED);

    expect(store.commercialTerms()).toEqual(NEGOTIATED);
    expect(store.termsFor(PaymentMethod.PIX)).toEqual(NEGOTIATED.PIX);
    expect(store.termsFor(PaymentMethod.CREDIT_CARD)).toEqual(NEGOTIATED.CREDIT_CARD);
    expect(store.updatedAt.getTime()).toBeGreaterThan(
      new Date('2026-01-01T00:00:00.000Z').getTime(),
    );
  });

  it('accepts the edges of every range in every line, including zero', () => {
    const store = storeWithDefaults();
    const floor = { feePercent: 0, feeFixed: 0, releaseDays: 0 };
    const ceiling = { feePercent: 10, feeFixed: 1000, releaseDays: 90 };

    // Zero is a real condition -- a demo store pays nothing and is released today.
    expect(() => store.updateCommercialTerms({ PIX: floor, CREDIT_CARD: ceiling })).not.toThrow();
    expect(() => store.updateCommercialTerms({ PIX: ceiling, CREDIT_CARD: floor })).not.toThrow();
  });

  const outOfRange: Array<[string, Partial<MethodTerms>]> = [
    ['fee above the ceiling', { feePercent: 10.1 }],
    ['negative fee', { feePercent: -0.1 }],
    ['fixed fee above the ceiling', { feeFixed: 1001 }],
    ['negative fixed fee', { feeFixed: -1 }],
    ['fractional fixed fee', { feeFixed: 15.5 }],
    ['release beyond the horizon', { releaseDays: 91 }],
    ['negative release', { releaseDays: -1 }],
    ['fractional release day', { releaseDays: 1.5 }],
    ['NaN', { feePercent: Number.NaN }],
    ['Infinity', { feePercent: Number.POSITIVE_INFINITY }],
  ];

  describe.each(COMMERCIAL_TERMS_METHODS)('with the %s line out of range', (method) => {
    it.each(outOfRange)('refuses %s, and leaves the store untouched', (_label, bad) => {
      const store = storeWithDefaults();
      const before = store.commercialTerms();

      // The other line is valid and different: it must not get in alone.
      const terms = { ...NEGOTIATED, [method]: { ...NEGOTIATED[method], ...bad } };

      expect(() => store.updateCommercialTerms(terms)).toThrow(InvalidCommercialTermsError);
      expect(store.commercialTerms()).toEqual(before);
    });

    it('names the method and the field in the error, so the desk can fix it', () => {
      const terms = { ...NEGOTIATED, [method]: { ...NEGOTIATED[method], releaseDays: 91 } };

      expect(() => storeWithDefaults().updateCommercialTerms(terms)).toThrow(
        `${method}.releaseDays`,
      );
    });

    it('refuses the condition without this line', () => {
      const store = storeWithDefaults();
      const before = store.commercialTerms();
      const { [method]: _missing, ...rest } = NEGOTIATED;

      expect(() => store.updateCommercialTerms(rest as CommercialTerms)).toThrow(
        InvalidCommercialTermsError,
      );
      expect(store.commercialTerms()).toEqual(before);
    });
  });

  it('hands out copies: only updateCommercialTerms changes the condition', () => {
    const store = storeWithDefaults();

    store.commercialTerms().PIX.feePercent = 9;
    store.termsFor(PaymentMethod.PIX).feePercent = 9;

    expect(store.termsFor(PaymentMethod.PIX).feePercent).toBe(1.5);
  });

  it('does not touch the live enablement', () => {
    const store = storeWithDefaults();

    store.updateCommercialTerms(NEGOTIATED);

    expect(store.liveStatus).toBe(StoreLiveStatus.NOT_REQUESTED);
    expect(store.liveStatusChangedAt).toBeUndefined();
  });
});
