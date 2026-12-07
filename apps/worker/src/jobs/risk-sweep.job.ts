import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { RiskSweepUseCase } from '@hockpay/core';
import { runExclusiveCronJob } from '../common/cron-guard';
import { WorkerCronScheduler } from '../common/worker-cron-scheduler';

/**
 * The risk engine's sweep (docs/adr/0011).
 *
 * It only calls the use case: the rules, the cut and what counts as a store to
 * sweep live in `RiskSweepUseCase`. The distributed lock keeps two workers from
 * sweeping at once; the partial unique index on `suspicions` is the database's
 * defence underneath.
 */
@Injectable()
export class RiskSweepJob implements OnModuleInit {
  private readonly logger = new Logger(RiskSweepJob.name);

  constructor(
    private readonly riskSweepUseCase: RiskSweepUseCase,
    @Optional()
    private readonly cronScheduler?: WorkerCronScheduler,
  ) {}

  onModuleInit(): void {
    this.cronScheduler?.registerCronJob({
      name: RiskSweepJob.name,
      envName: 'WORKER_CRON_RISK_SWEEP',
      defaultExpression: '*/5 * * * *',
      onTick: () => this.handleSweep(),
    });
  }

  async handleSweep(): Promise<void> {
    await runExclusiveCronJob(RiskSweepJob.name, this.logger, async () => {
      const result = await this.riskSweepUseCase.execute();

      for (const failure of result.failures) {
        this.logger.error(
          `Risk sweep failed for store ${failure.storeId} type ${failure.type}: ${failure.error}`,
        );
      }
      if (result.raised.length > 0) {
        this.logger.log(
          `Risk sweep raised ${result.raised.length} Suspicion(s) over ${result.storesSwept} store(s): ${result.raised
            .map((suspicion) => `${suspicion.type} ${suspicion.id} store=${suspicion.storeId}`)
            .join(', ')}`,
        );
      }
    });
  }
}
