import { SuspicionObject } from '../../domain/entities/suspicion.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';

export interface IListOpenSuspicionsInput {
  limit?: number;
  offset?: number;
}

/** The store a Suspicion is about, as the desk's list shows it. */
export interface SuspicionStoreSummary {
  id: string;
  name: string;
  slug: string;
}

export interface SuspicionListItem extends SuspicionObject {
  store: SuspicionStoreSummary;
}

export type IListOpenSuspicionsOutput = OffsetPage<SuspicionListItem>;

/**
 * Use Case: the desk's list of open Suspicions, oldest first.
 *
 * A pure read: it does not write `store.investigated` (docs/adr/0002). Going
 * from a Suspicion to the store's data is investigating, and that has its own
 * door, `GET /operator/stores/:id`. No `environment` either: a Suspicion only
 * exists in LIVE.
 */
export class ListOpenSuspicionsUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListOpenSuspicionsInput = {}): Promise<IListOpenSuspicionsOutput> {
    const { limit, offset } = clampOffsetPage(input);

    return this.unitOfWork.execute(async (repos) => {
      const [suspicions, total] = await Promise.all([
        repos.suspicionRepository.listOpen({ limit, offset }),
        repos.suspicionRepository.countOpen(),
      ]);

      const storeIds = [...new Set(suspicions.map((suspicion) => suspicion.storeId))];
      const stores = storeIds.length ? await repos.storeRepository.findByIds(storeIds) : [];
      const byId = new Map(stores.map((store) => [store.id, store]));

      return {
        data: suspicions.map((suspicion) => {
          const store = byId.get(suspicion.storeId);
          return {
            ...suspicion.toObject(),
            store: {
              id: suspicion.storeId,
              name: store?.name ?? '',
              slug: store?.slug ?? '',
            },
          };
        }),
        total,
        limit,
        offset,
      };
    });
  }
}
