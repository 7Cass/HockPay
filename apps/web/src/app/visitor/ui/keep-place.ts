import { DOCUMENT, DestroyRef, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { arrival } from './arrival';

const KEY = 'hockpay-landing-place';

/** What has an address of its own, in the order it comes: a place is told from these. */
const PIECES = 'main[id], main section[id], main li[id]';

interface Place {
  /** A piece of the page, and how far from the top of the window it started. */
  readonly id: string;
  readonly top: number;
}

/**
 * The page is drawn after the browser looked for the place to open it at, so a
 * link to a section, a reload and the back button would all miss it. Takes the
 * reader to the section in the address, or back to where they were. A link from
 * another screen is a new visit, and starts at the top, the keyboard too.
 * The page comes back with everything folded as it was born, so the way down to a
 * place may be shorter than it was: what is kept is the piece it was at.
 * Call it from the page's constructor.
 */
export function keepPlace(): void {
  const document = inject(DOCUMENT);
  const router = inject(Router);
  const how = arrival(router);
  const save = () => remember(placeIn(document));

  router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
    if (event instanceof NavigationStart) save();
  });

  afterNextRender(() => {
    addEventListener('pagehide', save);
    if (how !== 'address') document.querySelector('main')?.focus({ preventScroll: true });
    if (how === 'link') return;

    const place = how === 'history' || wasReloaded() ? recall() : null;
    const piece = place && document.getElementById(place.id);
    const section = document.getElementById(location.hash.slice(1));
    if (!piece && !section) return;

    const go = () => {
      if (piece) scrollTo({ top: scrollY + pastIts(piece, place.top), behavior: 'instant' });
      else section?.scrollIntoView({ behavior: 'instant' });
    };
    go();
    // The fonts change the height of what is above, unless the reader already moved on.
    const landed = scrollY;
    void document.fonts?.ready.then(() => {
      if (Math.abs(scrollY - landed) < 2) go();
    });
  });

  inject(DestroyRef).onDestroy(() => removeEventListener('pagehide', save));
}

function wasReloaded(): boolean {
  const [entry] = performance.getEntriesByType('navigation');
  return (entry as PerformanceNavigationTiming | undefined)?.type === 'reload';
}

/** The first piece that starts on screen, or the one that fills it. */
function placeIn(document: Document): Place | null {
  let place: Place | null = null;
  for (const piece of document.querySelectorAll(PIECES)) {
    const { top } = piece.getBoundingClientRect();
    if (top >= innerHeight) break;
    place = { id: piece.id, top };
    if (top >= 0) break;
  }
  return place;
}

/**
 * How far the page has to go for the piece to start where it did. If what the reader
 * was in the middle of came back folded, the piece is shown from its start.
 */
function pastIts(piece: Element, was: number): number {
  const { top, height } = piece.getBoundingClientRect();
  return top - (-was > height ? 0 : was);
}

function remember(place: Place | null): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(place));
  } catch {
    // Without storage, the page opens at the top, as it did.
  }
}

function recall(): Place | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Place | null;
  } catch {
    return null;
  }
}
