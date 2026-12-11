import { DisputeStatus } from '../../domain/entities/dispute.entity';
import { InternalInvariantError } from '../../domain/errors/internal-invariant.error';
import { HeldDisputesSummary } from '../../domain/repositories/dispute.repository.interface';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView, toDisputeView } from '../services/dispute-view';

export interface IListDisputesInput {
  storeId: string;
  environment: Environment;
  status?: DisputeStatus;
  page?: number;
  limit?: number;
}

export interface IListDisputesOutput {
  disputes: DisputeView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /**
   * The part of `blocked` the Disputas hold (OPEN and UNDER_REVIEW), over
   * every Disputa of the store and environment, not just this page.
   */
  summary: HeldDisputesSummary;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * Use Case: the Disputas of the caller's store and environment, newest first,
 * filtered by status and paginated like the other merchant lists
 * (`page`/`limit`, `total`, `totalPages`), plus how much of the balance
 * they hold.
 */
export class ListDisputesUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListDisputesInput): Promise<IListDisputesOutput> {
    const page = Math.max(input.page ?? 1, 1);
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const filter = {
      storeId: input.storeId,
      environment: input.environment,
      status: input.status,
    };

    return this.unitOfWork.execute(async (repos) => {
      const disputes = await repos.disputeRepository.list({
        ...filter,
        limit,
        offset: (page - 1) * limit,
      });
      const total = await repos.disputeRepository.count(filter);
      const summary = await repos.disputeRepository.summarizeHeld({
        storeId: input.storeId,
        environment: input.environment,
      });
      const payments = await repos.paymentRepository.findByIdsAndStoreId(
        disputes.map((dispute) => dispute.paymentId),
        input.storeId,
      );
      const paymentById = new Map(payments.map((payment) => [payment.id, payment]));

      return {
        disputes: disputes.map((dispute) => {
          const payment = paymentById.get(dispute.paymentId);
          if (!payment) {
            throw new InternalInvariantError(
              `Dispute ${dispute.id} points at payment ${dispute.paymentId}, which is not there`,
            );
          }
          return toDisputeView(dispute, payment);
        }),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        summary,
      };
    });
  }
}
