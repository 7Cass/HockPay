import { AccountObject } from '../../domain/entities/account.entity';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { IAccountRepository } from '../../domain/repositories/account.repository.interface';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { NextRelease, findNextRelease } from '../services/next-release';

/**
 * Input DTO for GetAccountUseCase.
 */
export interface IGetAccountInput {
  storeId: string;
  environment: Environment;
}

/**
 * Output DTO for GetAccountUseCase.
 */
export interface IGetAccountOutput {
  account: AccountObject;
  /** What falls next, and when; null with nothing to release. */
  nextRelease: NextRelease | null;
}

/**
 * Use Case: Get Account
 *
 * This use case handles retrieving a store's financial account.
 * It will return the balances (available, pending, blocked) in raw cents,
 * and the next Liberacao beside them.
 */
export class GetAccountUseCase {
  constructor(
    private readonly accountRepository: IAccountRepository,
    private readonly paymentRepository: IPaymentRepository,
  ) {}

  async execute(input: IGetAccountInput): Promise<IGetAccountOutput> {
    const account = await this.accountRepository.findByStoreIdAndEnvironment(
      input.storeId,
      input.environment,
    );

    if (!account) {
      throw new AccountNotFoundError(input.storeId);
    }

    return {
      account: account.toObject(),
      nextRelease: await findNextRelease(this.paymentRepository, input.storeId, input.environment),
    };
  }
}
