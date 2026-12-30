import { DestroyRef, Directive, ElementRef, afterNextRender, inject, signal } from '@angular/core';

/**
 * Gives the element the class `is-seen` once it is all on screen, and leaves it there.
 * What happens to it then is up to the style of who uses it.
 */
@Directive({ selector: '[appSeen]', host: { '[class.is-seen]': 'seen()' } })
export class Seen {
  protected readonly seen = signal(false);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    let observer: IntersectionObserver | undefined;

    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') {
        this.seen.set(true);
        return;
      }
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return;
          this.seen.set(true);
          observer?.disconnect();
        },
        { threshold: 1 },
      );
      observer.observe(host);
    });

    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }
}
