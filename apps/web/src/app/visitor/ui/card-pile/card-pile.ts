import { Component, computed, signal } from '@angular/core';
import { LINKS } from '../../domain/links';
import { TEST_CARDS, cardAnswer } from '../../domain/test-cards';
import { copyFeedback } from '../copy-feedback';

/** Declined, and still a 201: the answer that surprises whoever never charged a card. */
const FIRST_OPEN = TEST_CARDS.findIndex((card) => card.failedReason === 'insufficient_funds');

/**
 * The Test Cards as a pile in a pocket: every card shows its edge, and the one
 * picked comes out whole while the ones in front of it sink. Beside it, what
 * the API answers to that number.
 */
@Component({
  selector: 'app-card-pile',
  templateUrl: './card-pile.html',
  styleUrl: './card-pile.css',
})
export class CardPile {
  protected readonly links = LINKS;
  protected readonly cards = TEST_CARDS.map((card) => ({
    ...card,
    groups: card.number.match(/\d{4}/g) ?? [],
    tail: card.number.slice(-4),
  }));

  protected readonly open = signal(FIRST_OPEN);
  protected readonly card = computed(() => this.cards[this.open()]);
  protected readonly answer = computed(() =>
    cardAnswer(this.card()).map((text) => ({ text, hot: /"(status|failedReason)"/.test(text) })),
  );

  protected readonly clipboard = copyFeedback();

  protected pick(index: number): void {
    this.open.set(index);
    this.clipboard.clear();
  }
}
