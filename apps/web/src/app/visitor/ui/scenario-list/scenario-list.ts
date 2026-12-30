import { Component, input, signal } from '@angular/core';
import { BuyerScreen } from '../../domain/buyer-screens';

interface Excerpt {
  readonly label: string;
  readonly code: string;
}

export interface Scenario {
  readonly state: string;
  readonly tone: 'ok' | 'bad' | 'warn' | 'neutral';
  /** The question this ending puts to your application. */
  readonly asks: string;
  /** The request that brings the charge to this ending. */
  readonly sent: Excerpt;
  /** Where the buyer ends up, when the ending has a screen for them. */
  readonly seen?: BuyerScreen;
  /** What your application gets for it, and where. */
  readonly got: Excerpt;
}

/**
 * The endings as an editorial list. Each row takes its ending's color and opens
 * into the request that forces it, the screen the buyer is left with and what your
 * application gets. Rows open and close on their own, so nothing above the pointer
 * ever moves.
 */
@Component({
  selector: 'app-scenario-list',
  templateUrl: './scenario-list.html',
  styleUrl: './scenario-list.css',
})
export class ScenarioList {
  readonly scenarios = input.required<readonly Scenario[]>();

  /** The first one starts open: it shows what the others hold. */
  private readonly open = signal<ReadonlySet<number>>(new Set([0]));

  protected isOpen(index: number): boolean {
    return this.open().has(index);
  }

  protected toggle(index: number): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }
}
