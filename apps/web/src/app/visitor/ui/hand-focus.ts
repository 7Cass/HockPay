import { ElementRef, Injector, Signal, afterNextRender, inject } from '@angular/core';

/**
 * For a button that leaves the page when pressed: hands the focus to the one
 * that took its place, so a keyboard or a screen reader does not fall back to
 * the top of the document. Call it from a component constructor.
 */
export function handFocus(group: Signal<ElementRef<HTMLElement>>): () => void {
  const injector = inject(Injector);
  return () =>
    afterNextRender(
      () => group().nativeElement.querySelector('button')?.focus({ preventScroll: true }),
      { injector },
    );
}
