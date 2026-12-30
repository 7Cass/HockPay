import { Component, booleanAttribute, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OpeningLink } from '../opening-link/opening-link';
import { SectionHref } from '../section-href';
import { SendLink } from '../send-link/send-link';
import { WAY_SAYS, WayIn, wayIn } from '../way-in';

/** The ways in that are another screen; the others are a place on this page. */
const SCREENS: Readonly<Partial<Record<WayIn, string>>> = {
  'sign-up': '/register',
  panel: '/dashboard',
};

/**
 * The way in, the same wherever the page offers it: the sign-up, or the panel for who
 * already has an account and, where there would be no API to talk to, the first step of
 * running the project. A phone cannot take that step: there, the page is sent to the
 * computer that can.
 */
@Component({
  selector: 'app-start-link',
  imports: [RouterLink, OpeningLink, SectionHref, SendLink],
  template: `
    @if (screen(); as route) {
      <a [routerLink]="route" [class]="'lp-pill ' + size()" appOpening>
        {{ says() }}
        <svg class="lp-arrow" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </a>
    } @else {
      <a [href]="'subir' | section" [class]="'lp-pill ' + size()" [class.is-local]="far()">
        {{ says() }}
        <svg
          class="lp-arrow"
          [class]="after() ? 'up' : 'down'"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path [attr.d]="after() ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6'" />
        </svg>
      </a>
      @if (far()) {
        <app-send-link [size]="size()" />
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }

    /* A seta anda para onde a página vai. */
    .lp-pill:hover .down {
      translate: 0 0.2em;
    }

    .lp-pill:hover .up {
      translate: 0 -0.2em;
    }

    @media (prefers-reduced-motion: reduce) {
      .lp-pill:hover :is(.down, .up) {
        translate: none;
      }
    }

    @media (pointer: coarse) {
      .is-local {
        display: none;
      }
    }
  `,
})
export class StartLink {
  /** The larger pills are for the top and the end of the page. */
  readonly size = input<'' | 'lp-pill-lg' | 'lp-pill-xl'>('');
  /** Below the steps it leads to: the arrow points back up at them. */
  readonly after = input(false, { transform: booleanAttribute });

  private readonly way = wayIn();
  protected readonly screen = computed(() => SCREENS[this.way()]);
  protected readonly says = computed(() => WAY_SAYS[this.way()]);
  protected readonly far = computed(() => this.way() === 'elsewhere');
}
