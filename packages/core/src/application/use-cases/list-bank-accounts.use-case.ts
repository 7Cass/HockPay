import {
  BankAccountUsage,
  IBankAccountRepository,
  WithdrawalTally,
} from '../../domain/repositories/bank-account.repository.interface';
import { BankAccount } from '../../domain/entities/bank-account.entity';
import { Environment } from '../../domain/value-objects/environment.vo';

export interface BankAccountWithUsage {
  bankAccount: BankAccount;
  /** Algum saque, em qualquer ambiente: e o que impede apagar o destino. */
  hasWithdrawals: boolean;
  hasActiveWithdrawals: boolean;
  withdrawalCount: number;
  activeWithdrawalCount: number;
}

const NONE: WithdrawalTally = { total: 0, active: 0 };

/** Os saques de todos os ambientes somados. */
export function storeWideTally(usage: BankAccountUsage | undefined): WithdrawalTally {
  return Object.values(usage ?? {}).reduce(
    (sum, tally) => ({ total: sum.total + tally.total, active: sum.active + tally.active }),
    NONE,
  );
}

export class ListBankAccountsUseCase {
  constructor(private readonly bankAccountRepo: IBankAccountRepository) {}

  /**
   * Com `environment` (a sessao do lojista), as contagens sao so daquele
   * ambiente, para baterem com a lista de saques da mesma sessao. Sem ele (a
   * mesa do operador), contam a loja inteira. `hasWithdrawals` sempre olha a
   * loja inteira: o destino e da loja, e um saque LIVE impede apagar o destino
   * tambem numa sessao TEST.
   */
  async execute(storeId: string, environment?: Environment): Promise<BankAccountWithUsage[]> {
    const [accounts, usageByAccountId] = await Promise.all([
      this.bankAccountRepo.findByStoreId(storeId),
      this.bankAccountRepo.findUsageByStoreId(storeId),
    ]);

    return accounts.map((bankAccount) => {
      const usage = usageByAccountId[bankAccount.id];
      const storeWide = storeWideTally(usage);
      const counted = environment ? (usage?.[environment] ?? NONE) : storeWide;
      return {
        bankAccount,
        hasWithdrawals: storeWide.total > 0,
        hasActiveWithdrawals: counted.active > 0,
        withdrawalCount: counted.total,
        activeWithdrawalCount: counted.active,
      };
    });
  }
}
