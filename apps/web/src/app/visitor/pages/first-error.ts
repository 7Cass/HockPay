import { ElementRef, Injector, Signal, afterNextRender, inject } from '@angular/core';

/**
 * For a form sent with something wrong in it: takes the reader to the first field to fix,
 * which on a phone may be off screen. Call it from a component constructor.
 */
export function firstError(form: Signal<ElementRef<HTMLElement>>): () => void {
  const injector = inject(Injector);
  return () =>
    afterNextRender(
      () => form().nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      { injector },
    );
}
