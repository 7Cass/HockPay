import { Suspicion, SuspicionObject, SuspicionType } from '../../domain/entities/suspicion.entity';
import { riskWindow } from '../../domain/policies/risk-rule.policy';
import { SuspicionAlreadyOpenError } from '../../domain/errors/suspicion-already-open.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { RISK_RULES } from '../services/risk-rules';

export interface IRiskSweepInput {
  /** The sweep's clock. Defaults to now. */
  now?: Date;
}

export interface IRiskSweepOutput {
  /** Stores the sweep looked at: active and approved for LIVE. */
  storesSwept: number;
  raised: SuspicionObject[];
  /** (store, type) pairs whose sweep failed; the others still ran. */
  failures: Array<{ storeId: string; type: SuspicionType; error: string }>;
}

/**
 * Use Case: the risk engine's sweep.
 *
 * Looks at the LIVE movement of every active store approved for LIVE and
 * raises a Suspicion when a rule fires. It only flags (docs/adr/0011): no
 * payment, settlement or store is touched, and nothing is written on the
 * desk's trail (docs/adr/0002). The worker's cron only calls this.
 *
 * Each (store, type) is swept on its own (docs/adr/0012): its own transaction,
 * its own skip while one of that type is open, its own window cut. The types
 * do not read each other, so their order inside a store does not matter, and
 * the same movement may raise one Suspicion of each.
 *
 * A store that lost LIVE is not swept, and its open Suspicions stay open.
 */
export class RiskSweepUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IRiskSweepInput = {}): Promise<IRiskSweepOutput> {
    const now = input.now ?? new Date();

    const stores = await this.unitOfWork.execute((repos) => repos.storeRepository.listActive());
    const swept = stores.filter((store) => store.liveStatus === StoreLiveStatus.APPROVED);
    const types = Object.keys(RISK_RULES) as SuspicionType[];

    const raised: SuspicionObject[] = [];
    const failures: IRiskSweepOutput['failures'] = [];

    // One (store, type) per transaction: a failure in one does not hold the
    // other types of the store, nor the other stores.
    for (const store of swept) {
      for (const type of types) {
        try {
          const suspicion = await this.sweep(store.id, type, now);
          if (suspicion) raised.push(suspicion.toObject());
        } catch (error) {
          // Another sweep raised it between our `findOpen` and the write: the
          // Suspicion is open, which is what this sweep wanted. Not a failure.
          if (error instanceof SuspicionAlreadyOpenError) continue;
          failures.push({
            storeId: store.id,
            type,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    return { storesSwept: swept.length, raised, failures };
  }

  private sweep(storeId: string, type: SuspicionType, now: Date): Promise<Suspicion | null> {
    const rule = RISK_RULES[type];
    return this.unitOfWork.execute(async (repos) => {
      const open = await repos.suspicionRepository.findOpen(storeId, type);
      if (open) return null;

      const latest = await repos.suspicionRepository.findLatest(storeId, type);
      const window = riskWindow(now, rule.windowMs, latest?.evidence.windowEnd);

      const finding = await rule.evaluate(
        { payments: repos.paymentRepository, disputes: repos.disputeRepository },
        storeId,
        window,
      );
      if (!finding) return null;

      const { evaluation } = finding;
      const suspicion = Suspicion.raise({
        storeId,
        type,
        raisedAt: now,
        evidence: {
          measure: evaluation.measure,
          storeAverage: evaluation.storeAverage,
          floor: evaluation.floor,
          threshold: evaluation.threshold,
          reference: evaluation.reference,
          windowStart: window.from,
          windowEnd: window.to,
          paymentIds: finding.paymentIds,
          sampleSize: finding.sampleSize,
        },
      });
      await repos.suspicionRepository.create(suspicion);
      return suspicion;
    });
  }
}
