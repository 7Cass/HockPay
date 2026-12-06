import { SUSPICION_TYPE, Suspicion, SuspicionObject } from '../../domain/entities/suspicion.entity';
import {
  evaluateVolume,
  volumeHistoryRange,
  volumeWindow,
} from '../../domain/policies/volume-rule.policy';
import { SuspicionAlreadyOpenError } from '../../domain/errors/suspicion-already-open.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';

export interface IRiskSweepInput {
  /** The sweep's clock. Defaults to now. */
  now?: Date;
}

export interface IRiskSweepOutput {
  /** Stores the sweep looked at: active and approved for LIVE. */
  storesSwept: number;
  raised: SuspicionObject[];
  /** Stores whose sweep failed; the others still ran. */
  failures: Array<{ storeId: string; error: string }>;
}

/**
 * Use Case: the risk engine's sweep.
 *
 * Looks at the LIVE movement of every active store approved for LIVE and
 * raises a Suspicion when a rule fires. It only flags (docs/adr/0011): no
 * payment, settlement or store is touched, and nothing is written on the
 * desk's trail (docs/adr/0002). The worker's cron only calls this.
 *
 * A store that lost LIVE is not swept, and its open Suspicions stay open.
 */
export class RiskSweepUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IRiskSweepInput = {}): Promise<IRiskSweepOutput> {
    const now = input.now ?? new Date();

    const stores = await this.unitOfWork.execute((repos) => repos.storeRepository.listActive());
    const swept = stores.filter((store) => store.liveStatus === StoreLiveStatus.APPROVED);

    const raised: SuspicionObject[] = [];
    const failures: IRiskSweepOutput['failures'] = [];

    // One store per transaction: a failure in one does not hold the others.
    for (const store of swept) {
      try {
        const suspicion = await this.sweepVolume(store.id, now);
        if (suspicion) raised.push(suspicion.toObject());
      } catch (error) {
        // Another sweep raised it between our `findOpen` and the write: the
        // Suspicion is open, which is what this sweep wanted. Not a failure.
        if (error instanceof SuspicionAlreadyOpenError) continue;
        failures.push({
          storeId: store.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { storesSwept: swept.length, raised, failures };
  }

  private sweepVolume(storeId: string, now: Date): Promise<Suspicion | null> {
    return this.unitOfWork.execute(async (repos) => {
      const open = await repos.suspicionRepository.findOpen(storeId, SUSPICION_TYPE.VOLUME);
      if (open) return null;

      const latest = await repos.suspicionRepository.findLatest(storeId, SUSPICION_TYPE.VOLUME);
      const window = volumeWindow(now, latest?.evidence.windowEnd);

      const volume = await repos.paymentRepository.liveVolumeBetween(storeId, {
        from: window.start,
        to: window.end,
      });
      const historyTotal = await repos.paymentRepository.liveTotalBetween(
        storeId,
        volumeHistoryRange(window),
      );

      const evaluation = evaluateVolume({ measure: volume.total, historyTotal });
      if (!evaluation.fires) return null;

      const suspicion = Suspicion.raise({
        storeId,
        type: SUSPICION_TYPE.VOLUME,
        raisedAt: now,
        evidence: {
          measure: evaluation.measure,
          storeAverage: evaluation.storeAverage,
          floor: evaluation.floor,
          threshold: evaluation.threshold,
          reference: evaluation.reference,
          windowStart: window.start,
          windowEnd: window.end,
          paymentIds: volume.paymentIds,
        },
      });
      await repos.suspicionRepository.create(suspicion);
      return suspicion;
    });
  }
}
