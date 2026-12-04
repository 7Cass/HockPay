import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { RedisDistributedLockService } from './redis-distributed-lock.service';

interface RegisterWorkerCronJobInput {
  name: string;
  envName: string;
  defaultExpression: string;
  lockTtlMs?: number;
  onTick: () => Promise<void> | void;
}

@Injectable()
export class WorkerCronScheduler implements OnModuleDestroy {
  /** Cabe dentro dos 10 s que o Docker da entre SIGTERM e SIGKILL. */
  private static readonly SHUTDOWN_GRACE_MS = 8_000;

  private readonly logger = new Logger(WorkerCronScheduler.name);
  private readonly registeredJobNames = new Set<string>();
  private readonly inFlightTicks = new Set<Promise<void>>();

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly configService: ConfigService,
    @Optional()
    private readonly distributedLock?: RedisDistributedLockService,
  ) {}

  registerCronJob(input: RegisterWorkerCronJobInput): void {
    const expression = this.resolveExpression(input.envName, input.defaultExpression);

    let job: CronJob;
    try {
      job = new CronJob(expression, () => {
        void this.trackTick(this.runTick(input));
      });
    } catch (error) {
      throw new Error(
        `Invalid cron expression for ${input.envName} (${input.name}): "${expression}"`,
        { cause: error },
      );
    }

    this.schedulerRegistry.addCronJob(input.name, job);
    this.registeredJobNames.add(input.name);
    job.start();

    this.logger.log(`Registered cron job ${input.name} with ${input.envName}="${expression}"`);
  }

  /**
   * Para o agendamento e espera os ticks em voo (com teto). Sem esperar, o
   * tick seguia depois do shutdown com o cliente do lock ja fechado: o release
   * falhava e o lock ficava no Redis ate o TTL, travando o job no processo
   * novo. CronModule e destruido antes de QueueModule e CoreModule, entao fila e
   * banco ainda estao abertos aqui.
   */
  async onModuleDestroy(): Promise<void> {
    for (const name of this.registeredJobNames) {
      try {
        this.schedulerRegistry.deleteCronJob(name);
      } catch (error) {
        this.logger.warn(`Failed to delete cron job ${name}`, error);
      }
    }
    this.registeredJobNames.clear();

    if (this.inFlightTicks.size === 0) return;

    const graceMs = WorkerCronScheduler.SHUTDOWN_GRACE_MS;
    this.logger.log(
      `Waiting up to ${graceMs} ms for ${this.inFlightTicks.size} cron tick(s) in flight`,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const drained = await Promise.race([
      Promise.allSettled([...this.inFlightTicks]).then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), graceMs);
      }),
    ]);
    clearTimeout(timer);

    if (!drained) {
      this.logger.warn(
        `Shutting down with ${this.inFlightTicks.size} cron tick(s) still running; their locks expire by TTL`,
      );
    }
  }

  private trackTick(tick: Promise<void>): Promise<void> {
    this.inFlightTicks.add(tick);
    return tick.finally(() => {
      this.inFlightTicks.delete(tick);
    });
  }

  private resolveExpression(envName: string, defaultExpression: string): string {
    return this.configService.get<string>(envName) ?? defaultExpression;
  }

  private async runTick(input: RegisterWorkerCronJobInput): Promise<void> {
    try {
      if (!this.distributedLock) {
        await input.onTick();
        return;
      }

      const lockKey = `hockpay:worker:cron:${input.name}:lock`;
      const lockTtlMs = input.lockTtlMs ?? this.resolveLockTtlMs();
      const lock = await this.distributedLock.tryAcquire(lockKey, lockTtlMs);

      if (!lock) {
        this.logger.warn(`Skipping cron job ${input.name}; distributed lock is held`);
        return;
      }

      try {
        await input.onTick();
      } finally {
        const released = await this.distributedLock.release(lock);
        if (!released) {
          this.logger.warn(
            `Distributed lock for cron job ${input.name} was not released; token no longer owns ${lockKey}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(`Cron job ${input.name} failed`, error);
    }
  }

  private resolveLockTtlMs(): number {
    const configured = this.configService.get<string>('WORKER_CRON_LOCK_TTL_MS');
    const parsed = configured ? Number(configured) : NaN;

    return Number.isFinite(parsed) && parsed > 0 ? parsed : 5 * 60 * 1000;
  }
}
