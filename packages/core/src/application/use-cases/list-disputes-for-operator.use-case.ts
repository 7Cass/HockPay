import { DisputeStatus } from '../../domain/entities/dispute.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DeskDisputeView } from '../services/dispute-view';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';
import { toDeskViews } from './dispute.helpers';

export interface IListDisputesForOperatorInput {
  storeId?: string;
  environment?: Environment;
  /** Any of these; all statuses when absent. */
  statuses?: DisputeStatus[];
  limit?: number;
  offset?: number;
}

export type IListDisputesForOperatorOutput = OffsetPage<DeskDisputeView>;

/**
 * Use Case: the desk's queue of Disputas, from every store, newest first.
 *
 * Filtered by status, environment and store, each optional: the queue mixes
 * TEST and LIVE on purpose, and every item carries its own `environment`, so
 * nobody reads one as the other. A pure read: it writes nothing on the trail
 * (docs/adr/0002). The same list, narrowed to a store, an environment and
 * OPEN + UNDER_REVIEW, is the count the store page shows.
 */
export class ListDisputesForOperatorUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListDisputesForOperatorInput): Promise<IListDisputesForOperatorOutput> {
    const { limit, offset } = clampOffsetPage(input);
    const filter = {
      storeId: input.storeId,
      environment: input.environment,
      statuses: input.statuses?.length ? input.statuses : undefined,
    };

    return this.unitOfWork.execute(async (repos) => {
      const disputes = await repos.disputeRepository.listAcrossStores({
        ...filter,
        limit,
        offset,
      });
      const total = await repos.disputeRepository.countAcrossStores(filter);
      return { data: await toDeskViews(repos, disputes), total, limit, offset };
    });
  }
}
