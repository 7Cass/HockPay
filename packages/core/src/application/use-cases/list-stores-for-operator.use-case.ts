import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';

export interface IListStoresForOperatorInput {
  liveStatus?: StoreLiveStatus;
  limit?: number;
  offset?: number;
}

/**
 * What the desk sees about a store.
 *
 * This is deliberately the smallest set a decision needs: no ledger, no
 * payment, no webhook secret and no API key. Reading a merchant's data to
 * investigate a ticket is a slice of its own, and the parent PRD is explicit
 * that the operator never reads a secret at all.
 */
export interface OperatorStoreListItem {
  id: string;
  merchantId: string;
  name: string;
  slug: string;
  liveStatus: StoreLiveStatus;
  liveStatusReason?: string;
  liveStatusChangedAt?: Date;
  createdAt: Date;
}

export type IListStoresForOperatorOutput = OffsetPage<OperatorStoreListItem>;

/**
 * Use Case: the LIVE enablement queue.
 */
export class ListStoresForOperatorUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListStoresForOperatorInput = {}): Promise<IListStoresForOperatorOutput> {
    const { limit, offset } = clampOffsetPage(input);

    const [stores, total] = await this.unitOfWork.execute((repos) =>
      Promise.all([
        repos.storeRepository.listByLiveStatus({
          liveStatus: input.liveStatus,
          limit,
          offset,
        }),
        repos.storeRepository.countByLiveStatus({ liveStatus: input.liveStatus }),
      ]),
    );

    return {
      data: stores.map((store) => ({
        id: store.id,
        merchantId: store.merchantId,
        name: store.name,
        slug: store.slug,
        liveStatus: store.liveStatus,
        liveStatusReason: store.liveStatusReason,
        liveStatusChangedAt: store.liveStatusChangedAt,
        createdAt: store.createdAt,
      })),
      total,
      limit,
      offset,
    };
  }
}
