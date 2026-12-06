/**
 * Uma página das listas da mesa, como a API a devolve: os itens, o total do
 * filtro (todas as páginas somadas) e a janela pedida.
 */
export interface OffsetPage<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * A faixa que a página cobre, de quantos, e em que página se está —
 * "21–40 de 45 · página 2 de 3". A faixa responde onde se está; o total e o
 * "de N" respondem quanto falta. Sem itens, vazio.
 */
export function pageRange(page: {
  offset: number;
  count: number;
  total: number;
  limit: number;
}): string {
  if (page.count === 0) return '';
  const current = Math.floor(page.offset / page.limit) + 1;
  const pages = Math.max(Math.ceil(page.total / page.limit), 1);
  const total = page.total.toLocaleString('pt-BR');
  return `${page.offset + 1}–${page.offset + page.count} de ${total} · página ${current} de ${pages}`;
}
