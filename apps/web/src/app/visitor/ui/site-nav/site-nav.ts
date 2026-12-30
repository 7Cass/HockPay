import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { MOODS, blobPath } from '../../motion/blob';
import { OpeningLink } from '../opening-link/opening-link';
import { SectionHref } from '../section-href';
import { SendLink } from '../send-link/send-link';
import { StartLink } from '../start-link/start-link';
import { WAY_SAYS, wayIn } from '../way-in';

/** How much of the page's own button has to show for the bar not to repeat it. */
const ENOUGH = 0.6;

/** How long the page has to be still for a jump of the menu to be over. */
const STILL = 200;

/**
 * The landing's bar: it leaves while the reader goes down and comes back when
 * they go up, or when the keyboard reaches it. It marks the section on screen,
 * and stays to show it to whoever came by the menu; on a phone the sections live
 * in a sheet.
 */
@Component({
  selector: 'app-site-nav',
  imports: [RouterLink, OpeningLink, SectionHref, SendLink, StartLink],
  templateUrl: './site-nav.html',
  styleUrl: './site-nav.css',
  host: { '(document:keydown.escape)': 'dismissMenu()' },
})
export class SiteNav {
  readonly links = input.required<readonly { readonly id: string; readonly label: string }[]>();
  /** Where the page itself makes the same offer as the bar. */
  readonly offer = input<HTMLElement>();

  protected readonly scrolled = signal(false);
  protected readonly navHidden = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly way = wayIn();
  protected readonly says = WAY_SAYS;
  /** On a phone, one button at a time: the bar waits for the page's to leave the screen. */
  protected readonly offered = signal(true);
  /** The id of the section the reader is in. */
  protected readonly current = signal('');

  /** The brand: a small organism, still, in the page's color. */
  protected readonly mark = blobPath(MOODS.confirmed, 0.8, 11);

  private readonly burger = viewChild.required<ElementRef<HTMLButtonElement>>('burger');
  /** Runs while the page goes, by itself, to the section picked in the menu. */
  private jumping?: ReturnType<typeof setTimeout>;

  constructor() {
    const destroyRef = inject(DestroyRef);
    let lastY = 0;
    let spy: IntersectionObserver | undefined;
    let offerSpy: IntersectionObserver | undefined;

    const onScroll = () => {
      const y = window.scrollY;
      this.scrolled.set(y > 12);
      if (Math.abs(y - lastY) > 6) {
        this.navHidden.set(y > lastY && y > 160 && !this.menuOpen() && !this.jumping);
        lastY = y;
      }
      if (this.jumping) this.jump();
    };

    afterNextRender(() => {
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
      spy = this.watchSections();
      offerSpy = this.watchOffer();
    });

    destroyRef.onDestroy(() => {
      window.removeEventListener('scroll', onScroll);
      clearTimeout(this.jumping);
      spy?.disconnect();
      offerSpy?.disconnect();
    });
  }

  /** The menu moves the page: until it stops, going down is not the reader's doing. */
  protected jump(): void {
    this.menuOpen.set(false);
    clearTimeout(this.jumping);
    this.jumping = setTimeout(() => (this.jumping = undefined), STILL);
  }

  /** A link of the menu's button moves the page; sending the address leaves the menu open. */
  protected follow({ target }: Event): void {
    if (target instanceof Element && target.closest('a')) this.jump();
  }

  /** Esc closes the menu, and the keyboard goes back to the button that opened it. */
  protected dismissMenu(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.burger().nativeElement.focus();
  }

  /** Tab walked out of the open menu, into the page it covers. */
  protected focusLeft(event: FocusEvent): void {
    const { currentTarget: nav, relatedTarget: next } = event;
    if (nav instanceof Node && next instanceof Node && !nav.contains(next)) {
      this.menuOpen.set(false);
    }
  }

  private watchOffer(): IntersectionObserver | undefined {
    const offer = this.offer();
    if (!offer || typeof IntersectionObserver === 'undefined') {
      this.offered.set(false);
      return undefined;
    }

    const spy = new IntersectionObserver(
      ([entry]) => this.offered.set(entry.intersectionRatio >= ENOUGH),
      { threshold: ENOUGH },
    );
    spy.observe(offer);
    return spy;
  }

  /** The section under a line just above the middle of the screen is the current one. */
  private watchSections(): IntersectionObserver | undefined {
    if (typeof IntersectionObserver === 'undefined') return undefined;

    const spy = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (isIntersecting) this.current.set(target.id);
          else if (this.current() === target.id) this.current.set('');
        }
      },
      { rootMargin: '-45% 0px -55% 0px' },
    );
    for (const { id } of this.links()) {
      const section = document.getElementById(id);
      if (section) spy.observe(section);
    }
    return spy;
  }
}
