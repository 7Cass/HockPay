import { httpResource } from '@angular/common/http';
import { Signal, inject } from '@angular/core';

import type {
  DisputeEvidenceInput,
  DisputeView,
  ListDisputesResponse,
  PaymentObject,
} from '../domain/api-contracts';
import type { ListParams } from '../domain/list-params';
import { MerchantApi, type Result } from './api';
import { readable } from './resource-value';

/** O que a tela de Disputas escolhe, e o que a URL guarda. */
export interface DisputeQuery extends ListParams {
  readonly status: string;
  readonly page: number;
  readonly limit: number;
}

export const DISPUTE_QUERY: DisputeQuery = { status: '', page: 1, limit: 20 };

export const EMPTY_DISPUTES: ListDisputesResponse = {
  disputes: [],
  total: 0,
  page: 1,
  limit: DISPUTE_QUERY.limit,
  totalPages: 1,
  summary: { heldCount: 0, heldAmount: 0 },
};

export function disputesParams(query: DisputeQuery): Record<string, string | number> {
  return {
    page: query.page,
    limit: query.limit,
    ...(query.status ? { status: query.status } : {}),
  };
}

/** As Disputas da loja, no ambiente da sessão. */
export function disputesResource(query: Signal<DisputeQuery>) {
  const api = inject(MerchantApi);

  return readable(
    httpResource<ListDisputesResponse>(() => api.request('/disputes', disputesParams(query())), {
      defaultValue: EMPTY_DISPUTES,
    }),
  );
}

/**
 * Quanto do bloqueado está em Disputa. É o `summary` da lista, que vale para
 * todas as Disputas do ambiente; a página de um item só existe porque a
 * lista não sabe responder sem uma.
 */
export function heldDisputesResource() {
  const api = inject(MerchantApi);

  return readable(
    httpResource<ListDisputesResponse>(() => api.request('/disputes', { page: 1, limit: 1 }), {
      defaultValue: EMPTY_DISPUTES,
    }),
  );
}

export function disputeResource(id: Signal<string>) {
  const api = inject(MerchantApi);

  return readable(
    httpResource<{ dispute: DisputeView } | undefined>(() =>
      id() ? api.request(`/disputes/${id()}`) : undefined,
    ),
  );
}

/**
 * As escritas da Disputa.
 *
 * A Evidencia leva `Idempotency-Key` presa à intenção (a Disputa e o que foi
 * escrito): o lojista responde uma vez só, e reenviar a mesma resposta depois
 * de uma resposta perdida no caminho devolve a guardada em vez de um 409
 * `DISPUTE_NOT_OPEN`. Corrigir o texto depois de uma recusa é intenção nova.
 */
export class DisputeCommands {
  constructor(private readonly api: MerchantApi) {}

  submitEvidence(
    id: string,
    input: DisputeEvidenceInput,
  ): Promise<Result<{ dispute: DisputeView }>> {
    return this.api.post(`/disputes/${id}/evidence`, input, {
      intent: `evidence:${id}:${JSON.stringify(input)}`,
    });
  }

  /** Simulação TEST: decide a Disputa sem esperar a mesa. */
  simulate(
    id: string,
    outcome: 'win' | 'lose',
  ): Promise<Result<{ dispute: DisputeView; payment: PaymentObject }>> {
    return this.api.post(`/disputes/${id}/simulate/${outcome}`, {});
  }
}

export function disputeCommands(): DisputeCommands {
  return new DisputeCommands(inject(MerchantApi));
}

export type { DisputeView, ListDisputesResponse };
