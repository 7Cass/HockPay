import { DestroyRef, Injectable, Signal, afterNextRender, inject, signal } from '@angular/core';
import { ApiHealthService } from '../domain/api-contracts';
import { runsHere } from './runs-here';

/** While nobody answers: how long until it asks again, and how long once that took a while. */
const EVERY = 5000;
const LATER = 20_000;
const IN_A_ROW = 36;

/** One question for the whole app, whoever wants the answer, and only while somebody does. */
@Injectable({ providedIn: 'root' })
class Pulse {
  private readonly health = inject(ApiHealthService);
  private listeners = 0;
  private asked = 0;
  private next: ReturnType<typeof setTimeout> | undefined;

  readonly up = signal<boolean | null>(null);

  join(): void {
    if (this.listeners++ > 0) return;
    addEventListener('focus', this.askAgain);
    document.addEventListener('visibilitychange', this.askAgain);
    this.ask();
  }

  leave(): void {
    if (--this.listeners > 0) return;
    removeEventListener('focus', this.askAgain);
    document.removeEventListener('visibilitychange', this.askAgain);
    clearTimeout(this.next);
  }

  private readonly askAgain = () => {
    if (this.up() !== false || document.hidden) return;
    this.asked = 0;
    this.ask();
  };

  private ask(): void {
    clearTimeout(this.next);
    this.health.answers().subscribe((answered) => {
      this.up.set(answered);
      if (answered || this.listeners === 0) return;
      const slow = ++this.asked >= IN_A_ROW;
      // With the page behind another one, coming back to it asks again.
      if (slow && document.hidden) return;
      this.next = setTimeout(() => this.ask(), slow ? LATER : EVERY);
    });
  }
}

/**
 * Whether the API on the reader's computer is up. It is `null` until the answer
 * comes, and stays so for whoever opened the page from somewhere else. While it
 * is down, it keeps asking while the page is on screen, less often after a few
 * minutes, and starts over each time the reader comes back from the terminal. Call it from a component constructor.
 */
export function apiPulse(): Signal<boolean | null> {
  const pulse = inject(Pulse);
  if (runsHere()) {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      pulse.join();
      destroyRef.onDestroy(() => pulse.leave());
    });
  }
  return pulse.up.asReadonly();
}
