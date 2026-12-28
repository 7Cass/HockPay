import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import {
  IPaymentRepository,
  IStoreRepository,
  ReleasePaymentUseCase,
  SettlementCursor,
} from '@hockpay/core';
import { createWorkerRequestId } from '../common/request-id';
import { runExclusiveCronJob } from '../common/cron-guard';
import { WorkerCronScheduler } from '../common/worker-cron-scheduler';

export const SETTLEMENT_BATCH_SIZE = 100;
/**
 * Teto de lotes por loja numa execucao. O laco esvazia o backlog elegivel, mas
 * uma loja com volume fora da curva nao pode segurar o job das outras: o que
 * passar do teto fica para a execucao seguinte, com aviso no log.
 */
export const SETTLEMENT_MAX_BATCHES_PER_STORE = 50;

@Injectable()
export class SettlementJob implements OnModuleInit {
  private readonly logger = new Logger(SettlementJob.name);

  constructor(
    @Inject('IStoreRepository')
    private readonly storeRepository: IStoreRepository,
    @Inject('IPaymentRepository')
    private readonly paymentRepository: IPaymentRepository,
    private readonly releasePaymentUseCase: ReleasePaymentUseCase,
    @Optional()
    private readonly cronScheduler?: WorkerCronScheduler,
  ) {}

  onModuleInit(): void {
    this.cronScheduler?.registerCronJob({
      name: SettlementJob.name,
      envName: 'WORKER_CRON_SETTLEMENT',
      defaultExpression: '*/15 * * * *',
      onTick: () => this.handleSettlement(),
    });
  }

  async handleSettlement(): Promise<void> {
    await runExclusiveCronJob(SettlementJob.name, this.logger, async () => {
      this.logger.log('Starting settlement job...');
      await this.processSettlements();
    });
  }

  async processSettlements(): Promise<void> {
    const now = new Date();
    const stores = await this.storeRepository.listActive();
    let totalReleased = 0;
    let errors = 0;

    for (const store of stores) {
      try {
        const released = await this.processStorePayments(store.id, now);
        totalReleased += released;
      } catch (error) {
        this.logger.error(`Failed to process store ${store.id}:`, error);
        errors++;
      }
    }

    this.logger.log(`Settlement completed: ${totalReleased} payments released, ${errors} errors`);
  }

  private async processStorePayments(storeId: string, now: Date): Promise<number> {
    // A data prevista ja vem gravada no pagamento; o prazo da loja nao entra
    // aqui (docs/adr/0016). Le em ordem (expectedReleaseAt, id) e anda com o
    // cursor ate o lote vir incompleto. O cursor passa tambem pelos pagamentos
    // cuja liberacao falhou, entao eles nao voltam no lote seguinte nem
    // bloqueiam os que estao atras deles.
    let released = 0;
    let cursor: SettlementCursor | undefined;
    for (let batch = 0; batch < SETTLEMENT_MAX_BATCHES_PER_STORE; batch++) {
      const payments = await this.paymentRepository.findConfirmedForSettlement(
        storeId,
        now,
        SETTLEMENT_BATCH_SIZE,
        cursor,
      );

      if (payments.length === 0) {
        return released;
      }

      this.logger.log(`Processing ${payments.length} payments for store ${storeId}`);
      released += await this.releaseBatch(storeId, payments);

      if (payments.length < SETTLEMENT_BATCH_SIZE) {
        return released;
      }
      cursor = payments[payments.length - 1];
    }

    this.logger.warn(
      `Store ${storeId} reached ${SETTLEMENT_MAX_BATCHES_PER_STORE} settlement batches; the rest waits for the next run`,
    );
    return released;
  }

  private async releaseBatch(storeId: string, payments: SettlementCursor[]): Promise<number> {
    let released = 0;
    for (const payment of payments) {
      const requestId = createWorkerRequestId('settlement', payment.id);
      try {
        await this.releasePaymentUseCase.execute({
          storeId,
          paymentId: payment.id,
          requestId,
          systemInitiated: true,
        });
        released++;
      } catch (error) {
        this.logger.error(`Failed to release payment ${payment.id} requestId=${requestId}:`, error);
      }
    }

    return released;
  }
}
