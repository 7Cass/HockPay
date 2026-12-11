import { Dispute, DisputeStatus } from '../../domain/entities/dispute.entity';
import { Payment } from '../../domain/entities/payment.entity';
import { InternalInvariantError } from '../../domain/errors/internal-invariant.error';
import {
  ITransactedRepositories,
  IUnitOfWork,
} from '../../domain/repositories/unit-of-work.interface';
import { Environment } from '../../domain/value-objects/environment.vo';
import { DisputeView, toDisputeView } from '../services/dispute-view';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';

export interface IListDisputesForOperatorInput {
  storeId?: string;
  environment?: Environment;
  /** Any of these; all statuses when absent. */
  statuses?: DisputeStatus[];
  limit?: number;
  offset?: number;
}

/** The store a Disputa is about, as the desk shows it. */
export interface DeskDisputeStoreSummary {
  id: string;
  name: string;
  slug: string;
}

/** A Disputa as the desk reads it: the merchant's view plus the store. */
export type DeskDisputeView = DisputeView & { store: DeskDisputeStoreSummary };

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

/**
 * The desk's view of Disputas from any store: each with its store and its
 * payment, read a store at a time because the payment repository is scoped by
 * store.
 */
export async function toDeskViews(
  repos: Pick<ITransactedRepositories, 'paymentRepository' | 'storeRepository'>,
  disputes: Dispute[],
): Promise<DeskDisputeView[]> {
  const storeIds = [...new Set(disputes.map((dispute) => dispute.storeId))];
  const stores = storeIds.length ? await repos.storeRepository.findByIds(storeIds) : [];
  const storeById = new Map(stores.map((store) => [store.id, store]));

  const paymentById = new Map<string, Payment>();
  for (const storeId of storeIds) {
    const ids = disputes
      .filter((dispute) => dispute.storeId === storeId)
      .map((dispute) => dispute.paymentId);
    for (const payment of await repos.paymentRepository.findByIdsAndStoreId(ids, storeId)) {
      paymentById.set(payment.id, payment);
    }
  }

  return disputes.map((dispute) => {
    const payment = paymentById.get(dispute.paymentId);
    if (!payment) {
      throw new InternalInvariantError(
        `Dispute ${dispute.id} points at payment ${dispute.paymentId}, which is not there`,
      );
    }
    payment.attachDispute(dispute.toSummary());
    const store = storeById.get(dispute.storeId);
    return {
      ...toDisputeView(dispute, payment),
      store: { id: dispute.storeId, name: store?.name ?? '', slug: store?.slug ?? '' },
    };
  });
}
