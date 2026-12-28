import { IStoreRepository } from '../../domain/repositories/store.repository.interface';
import { CommercialTerms } from '../../domain/value-objects/commercial-terms.vo';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';

/**
 * Item representation for store listing.
 */
export interface StoreListItem {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  liveStatus: StoreLiveStatus;
  liveStatusReason?: string;
  liveStatusChangedAt?: Date;
  commercialTerms: CommercialTerms;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Input DTO for ListStoresUseCase.
 */
export interface IListStoresInput {
  merchantId: string;
}

/**
 * Output DTO for ListStoresUseCase.
 */
export interface IListStoresOutput {
  stores: StoreListItem[];
}

/**
 * Use Case: List Stores
 *
 * This use case handles listing all stores for a merchant.
 */
export class ListStoresUseCase {
  constructor(private readonly storeRepository: IStoreRepository) {}

  async execute(input: IListStoresInput): Promise<IListStoresOutput> {
    const stores = await this.storeRepository.findByMerchantId(input.merchantId);

    return {
      stores: stores.map((store) => ({
        id: store.id,
        name: store.name,
        slug: store.slug,
        isActive: store.isActive,
        liveStatus: store.liveStatus,
        liveStatusReason: store.liveStatusReason,
        liveStatusChangedAt: store.liveStatusChangedAt,
        commercialTerms: store.commercialTerms(),
        createdAt: store.createdAt,
        updatedAt: store.updatedAt,
      })),
    };
  }
}
