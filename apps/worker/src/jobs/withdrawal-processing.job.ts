import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import {
  ClaimProcessableWithdrawalsUseCase,
  CompleteWithdrawalUseCase,
  FailWithdrawalUseCase,
  MarkWithdrawalProcessingUseCase,
  RecordWithdrawalProcessingErrorUseCase,
  WithdrawalObject,
  decideWithdrawalRetry,
} from '@hockpay/core';
import { createWorkerRequestId } from '../common/request-id';
import { runExclusiveCronJob } from '../common/cron-guard';
import { WorkerCronScheduler } from '../common/worker-cron-scheduler';

@Injectable()
export class WithdrawalProcessingJob implements OnModuleInit {
  private readonly logger = new Logger(WithdrawalProcessingJob.name);

  constructor(
    private readonly claimProcessableWithdrawalsUseCase: ClaimProcessableWithdrawalsUseCase,
    private readonly markProcessingUseCase: MarkWithdrawalProcessingUseCase,
    private readonly completeWithdrawalUseCase: CompleteWithdrawalUseCase,
    private readonly failWithdrawalUseCase: FailWithdrawalUseCase,
    private readonly recordProcessingErrorUseCase: RecordWithdrawalProcessingErrorUseCase,
    @Optional()
    private readonly cronScheduler?: WorkerCronScheduler,
  ) {}

  onModuleInit(): void {
    this.cronScheduler?.registerCronJob({
      name: WithdrawalProcessingJob.name,
      envName: 'WORKER_CRON_WITHDRAWAL_PROCESSING',
      defaultExpression: '*/15 * * * * *',
      onTick: () => this.handleWithdrawals(),
    });
  }

  async handleWithdrawals(): Promise<void> {
    await runExclusiveCronJob(WithdrawalProcessingJob.name, this.logger, async () => {
      await this.processPendingWithdrawals();
    });
  }

  async processPendingWithdrawals(limit = 50): Promise<void> {
    const { withdrawals } = await this.claimProcessableWithdrawalsUseCase.execute({ limit });

    for (const withdrawal of withdrawals) {
      const requestId = createWorkerRequestId('withdrawal', withdrawal.id);
      try {
        await this.processClaimedWithdrawal(withdrawal, requestId);
      } catch (error) {
        this.logger.error(
          `Failed to process withdrawal ${withdrawal.id} requestId=${requestId}:`,
          error,
        );
      }
    }
  }

  async processWithdrawal(withdrawalId: string, requestId: string): Promise<void> {
    const processing = await this.markProcessingUseCase.execute({
      withdrawalId,
      requestId,
    });

    if (processing.alreadyProcessing) {
      return;
    }

    await this.processClaimedWithdrawal(processing.withdrawal, requestId);
  }

  private async processClaimedWithdrawal(
    withdrawal: WithdrawalObject,
    requestId: string,
  ): Promise<void> {
    try {
      await this.simulatePayout(withdrawal);
      await this.completeWithdrawalUseCase.execute({
        withdrawalId: withdrawal.id,
        requestId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const decision = decideWithdrawalRetry({
        processingAttempts: withdrawal.processingAttempts,
        now: new Date(),
      });

      if (decision.action === 'fail') {
        await this.failWithdrawalUseCase.execute({
          withdrawalId: withdrawal.id,
          requestId,
          reason: message,
        });
        return;
      }

      await this.recordProcessingErrorUseCase.execute({
        withdrawalId: withdrawal.id,
        error: message,
        nextProcessAt: decision.nextProcessAt,
      });
    }
  }

  protected async simulatePayout(withdrawal: WithdrawalObject): Promise<void> {
    if (process.env.WITHDRAWAL_SIMULATOR_FORCE_FAILURE === 'true') {
      throw new Error('Simulated withdrawal processor failure');
    }

    await Promise.resolve(withdrawal);
  }
}
