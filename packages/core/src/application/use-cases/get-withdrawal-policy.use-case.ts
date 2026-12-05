import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { IAccountRepository } from '../../domain/repositories/account.repository.interface';
import { IWithdrawalRepository } from '../../domain/repositories/withdrawal.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { readWithdrawalDailyUsage } from '../services/withdrawal-daily-usage';
import {
  WithdrawalDailyAllowance,
  WithdrawalPolicy,
  WithdrawalPolicyLimits,
} from '../services/withdrawal-policy.service';

export interface IGetWithdrawalPolicyInput {
  storeId: string;
  environment: Environment;
}

export interface IGetWithdrawalPolicyOutput {
  policy: WithdrawalPolicyLimits;
  today: WithdrawalDailyAllowance;
}

/**
 * A regra de saque e o dia da conta, para quem vai pedir um saque.
 *
 * As telas do lojista e da mesa avisam antes de mandar: valor fora da faixa,
 * limite do dia, quanto chega depois da taxa. Elas liam isso de copias da
 * regra, e copia diverge calada. Agora leem daqui, a mesma instancia de
 * `WithdrawalPolicy` que `CreateWithdrawalUseCase` usa para recusar, e o
 * mesmo "hoje" (`readWithdrawalDailyUsage`).
 *
 * O limite diario e por conta -- loja e ambiente --, entao a leitura tambem e.
 * A mesa reusa este use case com a loja da rota, como as outras leituras dela.
 */
export class GetWithdrawalPolicyUseCase {
  constructor(
    private readonly accountRepository: IAccountRepository,
    private readonly withdrawalRepository: IWithdrawalRepository,
    private readonly policy: WithdrawalPolicy = new WithdrawalPolicy(),
  ) {}

  async execute(input: IGetWithdrawalPolicyInput): Promise<IGetWithdrawalPolicyOutput> {
    const account = await this.accountRepository.findByStoreIdAndEnvironment(
      input.storeId,
      input.environment,
    );
    if (!account) throw new AccountNotFoundError(input.storeId);

    const usage = await readWithdrawalDailyUsage(this.withdrawalRepository, account.id);

    return {
      policy: this.policy.rules,
      today: this.policy.dailyAllowance(usage),
    };
  }
}
