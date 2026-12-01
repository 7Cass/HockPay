import { ITransactionRepository } from '../../domain/repositories/transaction.repository.interface';
import { IAccountRepository } from '../../domain/repositories/account.repository.interface';
import { TransactionType, DailyVolume } from '../../domain/entities/transaction.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { Environment } from '../../domain/value-objects/environment.vo';

export interface DashboardMetricsDto {
  currentBalance: {
    available: number;
    pending: number;
    blocked: number;
  };
  processing: {
    totalVolume: number; // sum of payment net amounts
    salesCount: number; // count of payments
    averageTicket: number; // totalVolume / salesCount
    feeVolume: number; // total fees paid
  };
  chartData: DailyVolume[];
}

export class GetDashboardMetricsUseCase {
  constructor(
    private readonly transactionRepo: ITransactionRepository,
    private readonly accountRepo: IAccountRepository,
  ) {}

  async execute(
    storeId: string,
    environment: Environment,
    startDate: Date,
    endDate: Date,
  ): Promise<DashboardMetricsDto> {
    // 1. Get current balance
    const account = await this.accountRepo.findByStoreIdAndEnvironment(storeId, environment);
    if (!account) {
      throw new AccountNotFoundError(storeId);
    }

    // 2. Processing metrics (from transactions marked as PAYMENT_RECEIVED in this period).
    // A taxa sai da mesma linha: o ledger nao grava `FEE_CHARGED`, ele guarda a
    // taxa em `fee` do `PAYMENT_RECEIVED`. Somar `FEE_CHARGED` devolvia sempre 0.
    const received = await this.transactionRepo.sumByTypeAndDateRange(
      account.id,
      TransactionType.PAYMENT_RECEIVED,
      startDate,
      endDate,
    );
    const totalVolume = received.netAmount;

    // To get the transaction count efficiently, we can use countWithFilters
    const salesCount = await this.transactionRepo.countWithFilters({
      accountId: account.id,
      type: TransactionType.PAYMENT_RECEIVED,
      startDate,
      endDate,
    });

    // 3. Chart Data (aggregation by day for the chart)
    const chartData = await this.transactionRepo.getDailyVolume(account.id, startDate, endDate);

    return {
      currentBalance: {
        available: account.available,
        pending: account.pending,
        blocked: account.blocked,
      },
      processing: {
        totalVolume: totalVolume,
        salesCount: salesCount,
        averageTicket: salesCount > 0 ? Math.round(totalVolume / salesCount) : 0,
        feeVolume: Math.abs(received.fee),
      },
      chartData,
    };
  }
}
