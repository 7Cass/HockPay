import { Component, computed, signal } from '@angular/core';
import { LINKS } from '../../domain/links';
import { TEST_CARDS, cardAnswer } from '../../domain/test-cards';
import { copyFeedback } from '../copy-feedback';
import { CopyIcon } from '../copy-icon';
import { OutLink } from '../out-link/out-link';
import { SectionHref } from '../section-href';

/** Declined, and still a 201: the answer that surprises whoever never charged a card. */
const FIRST_OPEN = TEST_CARDS.findIndex((card) => card.failedReason === 'insufficient_funds');

/**
 * The Test Cards as a pile in a pocket: every card shows its edge, and the one
 * picked comes out whole while the ones in front of it sink. Beside it, what
 * the API answers to that number.
 */
@Component({
  selector: 'app-card-pile',
  imports: [CopyIcon, OutLink, SectionHref],
  templateUrl: './card-pile.html',
  styleUrl: './card-pile.css',
})
export class CardPile {
  protected readonly links = LINKS;
  protected readonly cards = TEST_CARDS.map((card) => ({
    ...card,
    groups: card.number.match(/\d{4}/g) ?? [],
    tail: card.number.slice(-4),
    status: card.failedReason ? 'FAILED' : 'CONFIRMED',
    // A past date is declined whatever the number: this one shows both ways.
    expiry: card.failedReason === 'expired_card' ? '01/20' : '12/30',
  }));

  protected readonly open = signal(FIRST_OPEN);
  protected readonly card = computed(() => this.cards[this.open()]);
  protected readonly answer = computed(() =>
    cardAnswer(this.card()).map((text) => ({ text, hot: /"(status|failedReason)"/.test(text) })),
  );

  protected readonly clipboard = copyFeedback();

  /** The edge names every card; the open one is read whole, as it is seen. */
  protected nameOf(index: number): string {
    const { tail, label, groups } = this.cards[index];
    const name = `Final ${tail}: ${label}`;
    return this.open() === index ? `${name}, número ${groups.join(' ')}` : name;
  }

  protected pick(index: number): void {
    this.open.set(index);
    this.clipboard.clear();
  }
}
