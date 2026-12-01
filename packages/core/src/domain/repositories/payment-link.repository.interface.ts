import {
  PaymentLink,
  PaymentLinkListItem,
  PaymentLinkStats,
  PaymentLinkStatus,
} from '../entities/payment-link.entity';
import { Environment } from '../value-objects/environment.vo';

export interface ListPaymentLinksOptions {
  storeId: string;
  environment: Environment;
  page?: number;
  limit?: number;
  status?: PaymentLinkStatus;
  hasFailures?: boolean;
}

export interface ListPaymentLinksResult {
  items: PaymentLinkListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: PaymentLinkStats;
}

export interface IPaymentLinkRepository {
  save(link: PaymentLink): Promise<void>;
  update(link: PaymentLink): Promise<void>;
  findById(id: string): Promise<PaymentLink | null>;
  findByIdAndStoreId(id: string, storeId: string): Promise<PaymentLink | null>;
  findByIdAndStoreIdForUpdate(id: string, storeId: string): Promise<PaymentLink | null>;
  findListItemByIdAndStoreId(id: string, storeId: string): Promise<PaymentLinkListItem | null>;
  findByToken(token: string): Promise<PaymentLink | null>;
  findPublicByToken(token: string): Promise<PaymentLinkListItem | null>;
  findPublicByTokenForUpdate(token: string): Promise<PaymentLinkListItem | null>;
  /**
   * Grava a primeira abertura do link e nunca sobrescreve a anterior.
   *
   * E uma escrita propria, e nao um `update(link)`, porque a leitura publica
   * nao segura lock: um `update` com o agregado lido ali poderia regravar um
   * `cancelledAt` antigo por cima de um cancelamento concorrente.
   */
  markOpened(id: string, openedAt: Date): Promise<void>;
  list(options: ListPaymentLinksOptions): Promise<ListPaymentLinksResult>;
}
