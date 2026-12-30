import { ElementRef, Injector, Signal, afterNextRender, inject } from '@angular/core';

/**
 * For a button that leaves the page when pressed: hands the focus to what took
 * its place, another button most of the time, so a keyboard or a screen reader
 * does not fall back to the top of the document. Call it from a component constructor.
 */
export function handFocus(group: Signal<ElementRef<HTMLElement>>, heir = 'button'): () => void {
  const injector = inject(Injector);
  return () =>
    afterNextRender(
      () => group().nativeElement.querySelector<HTMLElement>(heir)?.focus({ preventScroll: true }),
      { injector },
    );
}
