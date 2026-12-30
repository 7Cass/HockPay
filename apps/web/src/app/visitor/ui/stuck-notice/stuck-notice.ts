import { Component, ElementRef, Injector, afterNextRender, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationError, NavigationStart, Router } from '@angular/router';

/**
 * The next screen did not arrive: no network, or a site that changed since the page
 * opened. Says which, takes the keyboard to the way out of it, and gives it back
 * when dismissed.
 */
@Component({
  selector: 'app-stuck-notice',
  templateUrl: './stuck-notice.html',
  styleUrl: './stuck-notice.css',
  host: { '(document:keydown.escape)': 'dismiss()', '(window:online)': 'networkIsBack()' },
})
export class StuckNotice {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  protected readonly why = signal<'offline' | 'online' | 'lost' | null>(null);
  /** The screen that was asked for: a whole load of it brings the site as it is now. */
  protected readonly wanted = signal('');
  private pressed: Element | null = null;

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (event instanceof NavigationStart) this.why.set(null);
        if (event instanceof NavigationError) this.show(event.url);
      });
  }

  private show(url: string): void {
    this.pressed = document.activeElement;
    this.wanted.set(url);
    this.why.set(navigator.onLine ? 'lost' : 'offline');
    this.focusFirst();
  }

  protected networkIsBack(): void {
    if (this.why() !== 'offline') return;
    const reading = this.host.contains(document.activeElement);
    this.why.set('online');
    if (reading) this.focusFirst();
  }

  protected dismiss(): void {
    if (!this.why()) return;
    this.why.set(null);
    if (this.pressed instanceof HTMLElement) this.pressed.focus({ preventScroll: true });
  }

  private focusFirst(): void {
    afterNextRender(
      () => this.host.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true }),
      { injector: this.injector },
    );
  }
}
