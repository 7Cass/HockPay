import { Component, input } from '@angular/core';

/** Two sheets, and a tick once the text is on the clipboard. */
@Component({
  selector: 'app-copy-icon',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      @if (done()) {
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      } @else {
        <path d="M9 9h10v11H9zM15 9V5H5v11h4" />
      }
    </svg>
  `,
  styles: `
    svg {
      width: 1.1em;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class CopyIcon {
  readonly done = input.required<boolean>();
}
