import { Store } from '../../domain/entities/store.entity';
import { StoreNotFoundError } from '../../domain/errors/store-not-found.error';
import { ITransactedRepositories } from '../../domain/repositories/unit-of-work.interface';

/**
 * Reads the store an action is for, or refuses with the 404 of an unknown
 * store.
 *
 * The desk's money routes run it as the idempotency precondition: the key
 * reservation has a foreign key to the store, so an unknown id used to surface
 * as a 500. The store it returns travels on to the use case, which then does
 * not read it a second time in the same transaction.
 */
export async function requireStore(
  repos: Pick<ITransactedRepositories, 'storeRepository'>,
  storeId: string,
): Promise<Store> {
  const store = await repos.storeRepository.findById(storeId);
  if (!store) throw new StoreNotFoundError(storeId);
  return store;
}
