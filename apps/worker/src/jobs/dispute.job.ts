import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import {
  IDisputeRepository,
  IPaymentRepository,
  LoseOverdueDisputeUseCase,
  OpenScheduledDisputeUseCase,
} from '@hockpay/core';
import { createWorkerRequestId } from '../common/request-id';
import { runExclusiveCronJob } from '../common/cron-guard';
import { WorkerCronScheduler } from '../common/worker-cron-scheduler';

/**
 * Teto de cada metade numa execucao. O que passar fica para a seguinte, um
 * minuto depois no default.
 */
export const DISPUTE_BATCH_SIZE = 100;

/**
 * O relogio da Disputa (docs/adr/0015), em TEST e LIVE e sem o gate de
 * habilitacao de LIVE, como o settlement:
 *
 * 1. abre as Disputas que o Cartao de teste agendou e cujo marcador venceu;
 * 2. perde as Disputas OPEN com o Prazo de resposta vencido.
 *
 * As regras moram nos casos de uso, que conferem de novo sob o lock; o job
 * so encontra os candidatos e isola a falha de cada um.
 */
@Injectable()
export class DisputeJob implements OnModuleInit {
  private readonly logger = new Logger(DisputeJob.name);

  constructor(
    @Inject('IPaymentRepository')
    private readonly paymentRepository: IPaymentRepository,
    @Inject('IDisputeRepository')
    private readonly disputeRepository: IDisputeRepository,
    private readonly openScheduledDisputeUseCase: OpenScheduledDisputeUseCase,
    private readonly loseOverdueDisputeUseCase: LoseOverdueDisputeUseCase,
    @Optional()
    private readonly cronScheduler?: WorkerCronScheduler,
  ) {}

  onModuleInit(): void {
    this.cronScheduler?.registerCronJob({
      name: DisputeJob.name,
      envName: 'WORKER_CRON_DISPUTES',
      defaultExpression: '* * * * *',
      onTick: () => this.handleDisputes(),
    });
  }

  async handleDisputes(): Promise<void> {
    await runExclusiveCronJob(DisputeJob.name, this.logger, async () => {
      const now = new Date();
      await this.openScheduled(now);
      await this.loseOverdue(now);
    });
  }

  private async openScheduled(now: Date): Promise<void> {
    const due = await this.paymentRepository.findDueScheduledDisputes(now, DISPUTE_BATCH_SIZE);

    for (const payment of due) {
      const requestId = createWorkerRequestId('dispute-open', payment.id);
      try {
        const result = await this.openScheduledDisputeUseCase.execute({
          storeId: payment.storeId,
          paymentId: payment.id,
          requestId,
          now,
        });
        if (result.outcome === 'opened') {
          this.logger.log(
            `Opened Dispute ${result.disputeId} for payment ${payment.id} requestId=${requestId}`,
          );
        } else if (result.outcome === 'cleared') {
          this.logger.log(
            `Cleared the scheduled Dispute of payment ${payment.id}: ${result.reason} requestId=${requestId}`,
          );
        }
      } catch (error) {
        this.logger.error(
          `Failed to open the scheduled Dispute of payment ${payment.id} requestId=${requestId}`,
          error,
        );
      }
    }
  }

  private async loseOverdue(now: Date): Promise<void> {
    const overdue = await this.disputeRepository.findOverdueOpen(now, DISPUTE_BATCH_SIZE);

    for (const dispute of overdue) {
      const requestId = createWorkerRequestId('dispute-deadline', dispute.id);
      try {
        const result = await this.loseOverdueDisputeUseCase.execute({
          disputeId: dispute.id,
          requestId,
          now,
        });
        if (result.outcome === 'lost') {
          this.logger.log(`Lost overdue Dispute ${dispute.id} requestId=${requestId}`);
        }
      } catch (error) {
        this.logger.error(
          `Failed to lose overdue Dispute ${dispute.id} requestId=${requestId}`,
          error,
        );
      }
    }
  }
}
