import { Signal, computed, signal } from '@angular/core';
import { sessionHint } from '../domain/api-contracts';
import { apiPulse } from './api-pulse';
import { canSignUp } from './runs-here';

/**
 * What stands between the reader and the product: nothing but the sign-up, not even
 * that for who already signed in from this browser, an API that is down on their
 * computer, or not having the project at all.
 */
export type WayIn = 'sign-up' | 'panel' | 'bring-up' | 'elsewhere';

/** One name for each, wherever the page offers it. */
export const WAY_SAYS: Readonly<Record<WayIn, string>> = {
  'sign-up': 'Criar sandbox',
  panel: 'Abrir o painel',
  'bring-up': 'Subir o projeto',
  elsewhere: 'Rodar no meu computador',
};

/** Every offer on the page follows this one. Call it from a component constructor. */
export function wayIn(): Signal<WayIn> {
  if (!canSignUp()) return signal<WayIn>('elsewhere').asReadonly();

  const up = apiPulse();
  const open: WayIn = sessionHint.known() ? 'panel' : 'sign-up';
  return computed(() => (up() === false ? 'bring-up' : open));
}
