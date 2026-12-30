import { Component, ElementRef, computed, signal, viewChild } from '@angular/core';
import {
  ATTEMPTS,
  MIN_SAMPLE,
  THRESHOLD,
  declineRate,
  declinedIn,
} from '../../domain/decline-watch';
import { freshPress } from '../fresh-press';
import { handFocus } from '../hand-focus';
import { SectionHref } from '../section-href';

type Verdict = 'confirmed' | 'dismissed';

const VERDICTS: Readonly<Record<Verdict, { stamp: string; trail: string; after: string }>> = {
  confirmed: {
    stamp: 'Confirmada',
    trail: 'teste de cartão, sete recusas em uma hora.',
    after: 'Confirmar não mexe na loja. Suspender é outra decisão, também sua.',
  },
  dismissed: {
    stamp: 'Descartada',
    trail: 'emissor fora do ar, a loja avisou antes.',
    after: 'A loja segue como estava, e o motivo fica no registro da mesa.',
  },
};

/**
 * The other side of the counter. Nine card attempts lie on the desk and the
 * risk engine stays quiet, because it only judges ten; the visitor plays the
 * tenth, the engine speaks up, and the visitor decides, as an operator does.
 */
@Component({
  selector: 'app-risk-desk',
  imports: [SectionHref],
  templateUrl: './risk-desk.html',
  styleUrl: './risk-desk.css',
})
export class RiskDesk {
  private readonly controls = viewChild.required<ElementRef<HTMLElement>>('controls');
  private readonly focusNext = handFocus(this.controls);
  /** Each button here takes the place of the one before: one press, one step. */
  private readonly fresh = freshPress();
  private readonly played = signal(MIN_SAMPLE - 1);
  private readonly attempts = computed(() => ATTEMPTS.slice(0, this.played()));

  protected readonly threshold = THRESHOLD;
  protected readonly total = MIN_SAMPLE;
  protected readonly declined = computed(() => declinedIn(this.attempts()));
  protected readonly rate = computed(() => declineRate(this.attempts()));
  protected readonly raised = computed(() => (this.rate() ?? 0) >= THRESHOLD);

  protected readonly verdict = signal<Verdict | null>(null);
  protected readonly ruling = computed(() => {
    const verdict = this.verdict();
    return verdict && VERDICTS[verdict];
  });

  /** The case for who hears it: the finding, then the decision, without the buttons. */
  protected readonly spoken = computed(() => {
    if (!this.raised()) return '';
    const ruling = this.ruling();
    return ruling
      ? `${ruling.stamp}. ${ruling.after}`
      : `Suspeita, Taxa de Recusa: ${this.rate()}%. ${this.declined()} de ${this.total} tentativas recusadas na última hora.`;
  });

  /**
   * The ten places. While the engine is quiet they follow the clock; once it
   * speaks, the declined ones step to the front, and pass the threshold mark.
   */
  protected readonly places = computed(() => {
    const played = this.attempts();
    const cards = ATTEMPTS.map((card, i) => ({
      tail: card.number.slice(-4),
      declined: !!card.failedReason,
      played: i < played.length,
      place: i,
    }));
    if (!this.raised()) return cards;

    const ordered = [...cards].sort((a, b) => Number(b.declined) - Number(a.declined));
    return cards.map((card) => ({ ...card, place: ordered.indexOf(card) }));
  });

  protected playTenth(): void {
    if (!this.fresh()) return;
    this.played.set(MIN_SAMPLE);
    this.focusNext();
  }

  protected decide(verdict: Verdict): void {
    if (!this.fresh()) return;
    this.verdict.set(verdict);
    this.focusNext();
  }

  protected restart(): void {
    if (!this.fresh()) return;
    this.verdict.set(null);
    this.played.set(MIN_SAMPLE - 1);
    this.focusNext();
  }
}
