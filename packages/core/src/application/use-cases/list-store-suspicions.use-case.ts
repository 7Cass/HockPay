import { SuspicionObject } from '../../domain/entities/suspicion.entity';
import { IUnitOfWork } from '../../domain/repositories/unit-of-work.interface';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface IListStoreSuspicionsInput {
  storeId: string;
  limit?: number;
  offset?: number;
}

export interface IListStoreSuspicionsOutput {
  /** Open and resolved; a resolved one carries its reason, operator and instant. */
  data: SuspicionObject[];
  /** The store's Suspicions, all pages together. */
  total: number;
  limit: number;
  offset: number;
}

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
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const offset = Math.max(input.offset ?? 0, 0);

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
