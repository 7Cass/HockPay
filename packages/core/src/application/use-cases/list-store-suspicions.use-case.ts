import { SuspicionObject } from '../../domain/entities/suspicion.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';
import { OffsetPage, clampOffsetPage } from '../services/offset-page';

export interface IListStoreSuspicionsInput {
  storeId: string;
  limit?: number;
  offset?: number;
}

export type IListStoreSuspicionsOutput = OffsetPage<SuspicionObject>;

/**
 * Use Case: the Suspicions of one store, newest first, open and resolved.
 *
 * The store's risk history, read on the store detail so the desk sees past
 * verdicts before deciding anything else about the store. A pure sub-read,
 * like the others of the detail: it does not write `store.investigated`
 * (docs/adr/0002) -- opening the store does. No `environment`: a Suspicion
 * only exists in LIVE.
 */
export class ListStoreSuspicionsUseCase {
  constructor(private readonly unitOfWork: IUnitOfWork) {}

  async execute(input: IListStoreSuspicionsInput): Promise<IListStoreSuspicionsOutput> {
    const { limit, offset } = clampOffsetPage(input);

    const [suspicions, total] = await this.unitOfWork.execute((repos) =>
      Promise.all([
        repos.suspicionRepository.listByStore({ storeId: input.storeId, limit, offset }),
        repos.suspicionRepository.countByStore(input.storeId),
      ]),
    );

    return {
      data: suspicions.map((suspicion) => suspicion.toObject()),
      total,
      limit,
      offset,
    };
  }
}
