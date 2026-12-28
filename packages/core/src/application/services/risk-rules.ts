import { SuspicionType } from '../../domain/entities/suspicion.entity';
import {
  ATYPICAL_AMOUNT_HISTORY_DAYS,
  ATYPICAL_AMOUNT_WINDOW_MS,
  evaluateAtypicalAmount,
} from '../../domain/policies/atypical-amount-rule.policy';
import {
  DECLINE_RATE_HISTORY_DAYS,
  DECLINE_RATE_WINDOW_MS,
  evaluateDeclineRate,
} from '../../domain/policies/decline-rate-rule.policy';
import {
  DISPUTE_RATE_HISTORY_DAYS,
  DISPUTE_RATE_WINDOW_MS,
  evaluateDisputeRate,
} from '../../domain/policies/dispute-rate-rule.policy';
import {
  RAPID_PAYMENTS_HISTORY_DAYS,
  RAPID_PAYMENTS_WINDOW_MS,
  evaluateRapidPayments,
} from '../../domain/policies/rapid-payments-rule.policy';
import { RiskEvaluation, riskHistoryRange } from '../../domain/policies/risk-rule.policy';
import {
  VOLUME_HISTORY_DAYS,
  VOLUME_WINDOW_MS,
  evaluateVolume,
} from '../../domain/policies/volume-rule.policy';
import { IDisputeRepository } from '../../domain/repositories/dispute.repository.interface';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { TimeRange } from '../../domain/value-objects/time-range.vo';

/**
 * What a rule found in a window that fired: the evaluation and the payments
 * behind it. The sweep adds the window and raises the Suspicion.
 */
export interface RiskFinding {
  evaluation: RiskEvaluation;
  paymentIds: string[];
  /**
   * What a rate was divided by (docs/adr/0014): the attempts in DECLINE_RATE,
   * the sales in DISPUTE_RATE. `null` in the other types.
   */
  sampleSize: number | null;
}

/** The ports a rule reads, both in the transaction of the sweep. */
export interface RiskReads {
  payments: IPaymentRepository;
  disputes: IDisputeRepository;
}

/**
 * One type of Suspicion, as the sweep runs it: how far back its window looks,
 * and how it reads the window and its history through the ports before applying
 * its pure policy. `null` when the rule does not fire.
 *
 * Every read is LIVE only and per store (the ports promise it). A rule never
 * reads another type's Suspicions (docs/adr/0012).
 */
export interface RiskRule {
  windowMs: number;
  evaluate(reads: RiskReads, storeId: string, window: TimeRange): Promise<RiskFinding | null>;
}

const volume: RiskRule = {
  windowMs: VOLUME_WINDOW_MS,
  async evaluate({ payments }, storeId, window) {
    const paid = await payments.liveVolumeBetween(storeId, window);
    const history = await payments.livePaidSummaryBetween(
      storeId,
      riskHistoryRange(window, VOLUME_HISTORY_DAYS),
    );

    const evaluation = evaluateVolume({ measure: paid.total, historyTotal: history.total });
    return evaluation.fires ? { evaluation, paymentIds: paid.paymentIds, sampleSize: null } : null;
  },
};

const atypicalAmount: RiskRule = {
  windowMs: ATYPICAL_AMOUNT_WINDOW_MS,
  async evaluate({ payments }, storeId, window) {
    const largest = await payments.liveLargestPaidBetween(storeId, window);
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
    const paymentIds = await payments.livePaidIdsAtLeast(storeId, window, evaluation.threshold);
    return { evaluation, paymentIds, sampleSize: null };
  },
};

const rapidPayments: RiskRule = {
  windowMs: RAPID_PAYMENTS_WINDOW_MS,
  async evaluate({ payments }, storeId, window) {
    const created = await payments.liveCreatedIdsBetween(storeId, window);
    const historyCount = await payments.liveCreatedCountBetween(
      storeId,
      riskHistoryRange(window, RAPID_PAYMENTS_HISTORY_DAYS),
    );

    const evaluation = evaluateRapidPayments({ windowCount: created.length, historyCount });
    return evaluation.fires ? { evaluation, paymentIds: created, sampleSize: null } : null;
  },
};

const declineRate: RiskRule = {
  windowMs: DECLINE_RATE_WINDOW_MS,
  async evaluate({ payments }, storeId, window) {
    const sample = await payments.liveCardAttemptsBetween(storeId, window);
    const history = await payments.liveCardAttemptSummaryBetween(
      storeId,
      riskHistoryRange(window, DECLINE_RATE_HISTORY_DAYS),
    );

    const evaluation = evaluateDeclineRate({
      window: { attempts: sample.attempts, declined: sample.declinedIds.length },
      history,
    });
    if (!evaluation?.fires) return null;
    // The Recusas are the payments behind the measure; the attempts that went
    // through are only counted, in the sample.
    return { evaluation, paymentIds: sample.declinedIds, sampleSize: sample.attempts };
  },
};

const disputeRate: RiskRule = {
  windowMs: DISPUTE_RATE_WINDOW_MS,
  async evaluate({ payments, disputes }, storeId, window) {
    const disputedIds = await disputes.liveDisputedPaymentIdsBetween(storeId, window);
    // The cut of the last Suspicion moves `window.from`, and only the Disputas
    // follow it: the sales are the 30 whole days (docs/adr/0017).
    const sales = await payments.liveCardSalesCountBetween(storeId, {
      from: new Date(window.to.getTime() - DISPUTE_RATE_WINDOW_MS),
      to: window.to,
    });
    const historyRange = riskHistoryRange(window, DISPUTE_RATE_HISTORY_DAYS);
    const history = {
      disputes: await disputes.liveOpenedCountBetween(storeId, historyRange),
      sales: await payments.liveCardSalesCountBetween(storeId, historyRange),
    };

    const evaluation = evaluateDisputeRate({
      window: { disputes: disputedIds.length, sales },
      history,
    });
    if (!evaluation?.fires) return null;
    return { evaluation, paymentIds: disputedIds, sampleSize: sales };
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
  DECLINE_RATE: declineRate,
  DISPUTE_RATE: disputeRate,
};
