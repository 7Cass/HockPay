import { DisputeNotFoundError } from '../../domain/errors/dispute-not-found.error';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView, toDisputeView } from '../services/dispute-view';
import { readDisputedPayment } from './dispute.helpers';

export interface IGetDisputeInput {
  storeId: string;
  environment: Environment;
  disputeId: string;
}

export interface IGetDisputeOutput {
  dispute: DisputeView;
}

/**
 * Use Case: one Disputa, with its payment summary. Only the caller's store and
 * environment: anything else is `DISPUTE_NOT_FOUND`.
 */
export class GetDisputeUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IGetDisputeInput): Promise<IGetDisputeOutput> {
    return this.unitOfWork.execute(async (repos) => {
      const dispute = await repos.disputeRepository.findById(input.disputeId);
      if (
        !dispute ||
        dispute.storeId !== input.storeId ||
        dispute.environment !== input.environment
      ) {
        throw new DisputeNotFoundError(input.disputeId);
      }
      const payment = await readDisputedPayment(repos, dispute);
      return { dispute: toDisputeView(dispute, payment) };
    });
  }
}
