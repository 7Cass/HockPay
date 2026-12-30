import { Component } from '@angular/core';

/** A link that leaves the site: opens in another tab, and says so before the click. */
@Component({
  selector: 'a[appOut]',
  template: `<ng-content /><svg class="lp-out-sign" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" /></svg
    ><span class="sr-only"> (abre em outra aba)</span>`,
  host: { class: 'lp-out', target: '_blank', rel: 'noopener' },
})
export class OutLink {}
