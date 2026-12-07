import { SuspicionType } from '../../domain/entities/suspicion.entity';
import {
  ATYPICAL_AMOUNT_HISTORY_DAYS,
  ATYPICAL_AMOUNT_WINDOW_MS,
  evaluateAtypicalAmount,
} from '../../domain/policies/atypical-amount-rule.policy';
import {
  RAPID_PAYMENTS_HISTORY_DAYS,
  RAPID_PAYMENTS_WINDOW_MS,
  evaluateRapidPayments,
} from '../../domain/policies/rapid-payments-rule.policy';
import {
  RiskEvaluation,
  RiskWindow,
  riskHistoryRange,
} from '../../domain/policies/risk-rule.policy';
import {
  VOLUME_HISTORY_DAYS,
  VOLUME_WINDOW_MS,
  evaluateVolume,
} from '../../domain/policies/volume-rule.policy';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';

/**
 * What a rule found in a window that fired: the evaluation and the payments
 * behind it. The sweep adds the window and raises the Suspicion.
 */
export interface RiskFinding {
  evaluation: RiskEvaluation;
  paymentIds: string[];
}

/**
 * One type of Suspicion, as the sweep runs it: how far back its window looks,
 * and how it reads the window and its history through the payments port
 * before applying its pure policy. `null` when the rule does not fire.
 *
 * Every read is LIVE only and per store (the port promises it). A rule never
 * reads another type's Suspicions (docs/adr/0012).
 */
export interface RiskRule {
  windowMs: number;
  evaluate(
    payments: IPaymentRepository,
    storeId: string,
    window: RiskWindow,
  ): Promise<RiskFinding | null>;
}

const volume: RiskRule = {
  windowMs: VOLUME_WINDOW_MS,
  async evaluate(payments, storeId, window) {
    const paid = await payments.liveVolumeBetween(storeId, { from: window.start, to: window.end });
    const history = await payments.livePaidSummaryBetween(
      storeId,
      riskHistoryRange(window, VOLUME_HISTORY_DAYS),
    );

    const evaluation = evaluateVolume({ measure: paid.total, historyTotal: history.total });
    return evaluation.fires ? { evaluation, paymentIds: paid.paymentIds } : null;
  },
};

const atypicalAmount: RiskRule = {
  windowMs: ATYPICAL_AMOUNT_WINDOW_MS,
  async evaluate(payments, storeId, window) {
    const range = { from: window.start, to: window.end };
    const largest = await payments.liveLargestPaidBetween(storeId, range);
    const history = await payments.livePaidSummaryBetween(
      storeId,
      riskHistoryRange(window, ATYPICAL_AMOUNT_HISTORY_DAYS),
    );

    const evaluation = evaluateAtypicalAmount({
      measure: largest,
      historyTotal: history.total,
      historyCount: history.count,
    });
    if (!evaluation.fires) return null;

    // Every payment of the window past the threshold, not only the largest:
    // the desk sees at once whether it was one payment or several.
    const paymentIds = await payments.livePaidIdsAtLeast(storeId, range, evaluation.threshold);
    return { evaluation, paymentIds };
  },
};

const rapidPayments: RiskRule = {
  windowMs: RAPID_PAYMENTS_WINDOW_MS,
  async evaluate(payments, storeId, window) {
    const created = await payments.liveCreatedIdsBetween(storeId, {
      from: window.start,
      to: window.end,
    });
    const historyCount = await payments.liveCreatedCountBetween(
      storeId,
      riskHistoryRange(window, RAPID_PAYMENTS_HISTORY_DAYS),
    );

    const evaluation = evaluateRapidPayments({ windowCount: created.length, historyCount });
    return evaluation.fires ? { evaluation, paymentIds: created } : null;
  },
};

/**
 * Every type the engine sweeps, one entry each. Keyed by the closed set, so a
 * new type does not compile until it has its rule.
 */
export const RISK_RULES: Readonly<Record<SuspicionType, RiskRule>> = {
  VOLUME: volume,
  ATYPICAL_AMOUNT: atypicalAmount,
  RAPID_PAYMENTS: rapidPayments,
};
