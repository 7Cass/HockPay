/**
 * The desk's paginated lists: a page by `limit`/`offset`, with the total
 * beside it so the screen can say "21-40 of 57".
 */
export interface OffsetPage<T> {
  data: T[];
  /** Items in the filter, all pages together. */
  total: number;
  limit: number;
  offset: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

/**
 * The page the caller asked for, kept in range: `limit` in 1..100 (50 when
 * absent), `offset` never negative.
 */
export function clampOffsetPage(input: { limit?: number; offset?: number }): {
  limit: number;
  offset: number;
} {
  return {
    limit: Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT),
    offset: Math.max(input.offset ?? 0, 0),
  };
}
