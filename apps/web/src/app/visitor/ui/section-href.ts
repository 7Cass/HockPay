import { DOCUMENT, Pipe, PipeTransform, inject } from '@angular/core';

/**
 * The address of a section of this same page: `<a [href]="'api' | section">`.
 * The site has a `<base>`, so a bare `#api` points at the root without the query,
 * and whoever came by an address with one would see the page load again.
 */
@Pipe({ name: 'section' })
export class SectionHref implements PipeTransform {
  private readonly here = inject(DOCUMENT).location;

  transform(id: string): string {
    return `${this.here.pathname}${this.here.search}#${id}`;
  }
}
