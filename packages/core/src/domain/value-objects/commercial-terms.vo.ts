import { PaymentMethod } from '../entities/payment.entity';

/**
 * The payment methods with a line in the commercial condition (ADR 0016).
 *
 * The one list of them: the entity, the repository and the API all walk it, so
 * a new method is one more entry here and one more row per store.
 */
export const COMMERCIAL_TERMS_METHODS = [PaymentMethod.PIX, PaymentMethod.CREDIT_CARD] as const;

export type CommercialTermsMethod = (typeof COMMERCIAL_TERMS_METHODS)[number];

/** What one method costs and how long its money takes to be released. */
export type MethodTerms = {
  feePercent: number;
  /** Cents. */
  feeFixed: number;
  /** Prazo de liberacao, in calendar days of Brasilia. */
  releaseDays: number;
};

/**
 * A store's commercial condition: one line per method, as the desk sets it and
 * as the trail records it.
 *
 * A `type` and not an `interface` on purpose: only a type alias gets the
 * implicit index signature that makes it assignable to `OperatorAuditState`,
 * which is what lets the whole condition go into a trail line's before/after.
 */
export type CommercialTerms = Record<CommercialTermsMethod, MethodTerms>;

/** What a new store is born with. */
export const DEFAULT_COMMERCIAL_TERMS: CommercialTerms = {
  [PaymentMethod.PIX]: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
  [PaymentMethod.CREDIT_CARD]: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
};

/**
 * A copy with exactly the known lines and fields, so no caller holds the
 * store's own object and nothing extra reaches the trail.
 */
export function copyCommercialTerms(terms: CommercialTerms): CommercialTerms {
  return Object.fromEntries(
    COMMERCIAL_TERMS_METHODS.map((method) => {
      const { feePercent, feeFixed, releaseDays } = terms[method];
      return [method, { feePercent, feeFixed, releaseDays }];
    }),
  ) as CommercialTerms;
}
