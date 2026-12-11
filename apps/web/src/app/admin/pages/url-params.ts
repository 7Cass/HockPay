import { inject } from '@angular/core';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';
import type { Observable } from 'rxjs';

export interface UrlParams {
  /** A query string da rota, a cada mudança — a primeira já na inscrição. */
  readonly changes: Observable<ParamMap>;
  /** Muda parâmetros na URL e mantém os outros; `null` tira o parâmetro. */
  set(patch: Record<string, string | number | null>): void;
  /** Anda na paginação; a primeira página some da URL. */
  goToOffset(offset: number): void;
}

/**
 * O estado das telas da mesa mora na URL: filtro, aba, ambiente e a janela da
 * paginação. É o que deixa o operador colar o link da fila na página 3, já
 * filtrada, no chamado — e o F5 não perder o lugar.
 *
 * Este é o encanamento que as telas copiavam entre si: ler o `offset` e
 * escrever a query string com `merge`. A tela continua decidindo o que cada
 * parâmetro quer dizer e quando recarrega. O console do lojista tem o
 * equivalente em `merchant/data/list-query.ts`; as duas pastas não dividem
 * código de tela (ADR 0009).
 *
 * Chamar num contexto de injeção (inicializador de campo ou construtor).
 */
export function urlParams(): UrlParams {
  const route = inject(ActivatedRoute);
  const router = inject(Router);

  const set = (patch: Record<string, string | number | null>) => {
    void router.navigate([], {
      relativeTo: route,
      queryParams: patch,
      queryParamsHandling: 'merge',
    });
  };

  return {
    changes: route.queryParamMap,
    set,
    goToOffset: (offset) => set({ offset: offset > 0 ? offset : null }),
  };
}

/** A janela da paginação na URL: `?offset=`, nunca negativa, `0` se ausente ou inválida. */
export function offsetFrom(params: ParamMap): number {
  return Math.max(Number(params.get('offset') ?? 0) || 0, 0);
}
