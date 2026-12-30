import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

/**
 * A link to another screen that says so while the screen is on its way: the
 * label keeps the room it had, and "Abrindo…" stands in it.
 */
@Component({
  selector: 'a[appOpening]',
  template: `
    <span class="label" [class.is-away]="opening()"><ng-content /></span>
    @if (opening()) {
      <span class="wait" role="status">Abrindo…</span>
    }
  `,
  styles: `
    :host {
      position: relative;
    }

    /* Fora da caixa: a seta e o sublinhado seguem sendo do próprio link. */
    .label {
      display: contents;
    }

    .label.is-away {
      visibility: hidden;
    }

    .wait {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      white-space: nowrap;
    }
  `,
  host: {
    '(click)': 'followed.set(true)',
    '[attr.aria-busy]': 'opening() || null',
    '[style.cursor]': 'opening() ? "progress" : null',
  },
})
export class OpeningLink {
  private readonly router = inject(Router);
  private readonly link = inject(RouterLink);

  /** The page has several links to the same screen: only the one pressed answers. */
  protected readonly followed = signal(false);
  protected readonly opening = computed(() => {
    const going = this.router.currentNavigation()?.extractedUrl;
    const here = this.link.urlTree;
    return (
      this.followed() &&
      !!going &&
      !!here &&
      this.router.serializeUrl(going) === this.router.serializeUrl(here)
    );
  });

  constructor() {
    effect(() => {
      if (!this.router.currentNavigation()) this.followed.set(false);
    });
  }
}
