import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { CHARGE_ID, CHARGE_MINUTES, EVENT_EXAMPLES } from '../../domain/api-examples';
import { money } from '../../domain/money';
import { prefersReducedMotion } from '../../motion/motion';
import { EventReceipt, ReceiptLine } from '../event-receipt/event-receipt';
import { OrganicBlob } from '../organic-blob/organic-blob';

/** The three endings a developer can force on a simulated charge. */
type Outcome = 'confirmed' | 'failed' | 'expired';
export type SimStatus = 'pending' | Outcome;

const { amount, netAmount } = EVENT_EXAMPLES.confirmed.data;
const { failedReason } = EVENT_EXAMPLES.failed.data;

/** What each ending prints on the receipt, and what a screen reader hears. */
const ENDINGS: Readonly<Record<Outcome, { note: string; spoken: string }>> = {
  confirmed: {
    note: `líquido de ${money(netAmount)}`,
    spoken: `Cobrança de ${money(amount)} confirmada. Líquido de ${money(netAmount)}.`,
  },
  failed: {
    note: failedReason,
    spoken: `Cobrança de ${money(amount)} falhou por saldo insuficiente. Nada foi cobrado.`,
  },
  expired: {
    note: 'QR vencido, nada cobrado',
    spoken: `Cobrança de ${money(amount)} expirada. Nada foi cobrado.`,
  },
};

const TONES = { confirmed: 'ok', failed: 'bad', expired: 'warn' } as const;

const COUNTDOWN_SECONDS = CHARGE_MINUTES * 60;

/**
 * Shown once to whoever arrives, after the time it takes to read the title: the
 * same title, ending two ways. Then the charge waits for them.
 */
const LAP: readonly Outcome[] = ['confirmed', 'failed'];
const LAP_STARTS = 2800;
const LAP_HOLDS = 1700;

/** A new charge is seen waiting for this long before it ends. */
const REOPENS = 380;

/**
 * The landing's centerpiece: a Pix charge whose ending the visitor picks.
 *
 * It ends twice by itself and then stops, with a charge still waiting; the first
 * pick ends that lap for good, and less motion skips it. As in the product, an
 * ending is final: picking another one opens a new charge.
 */
@Component({
  selector: 'app-payment-simulator',
  imports: [OrganicBlob, EventReceipt],
  templateUrl: './payment-simulator.html',
  styleUrl: './payment-simulator.css',
})
export class PaymentSimulator {
  /** What is still to happen, in order: each timer with what it brings. */
  private readonly timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  private countdown: ReturnType<typeof setInterval> | null = null;
  private sequence = 0;
  private step = 0;
  private readonly secondsLeft = signal(COUNTDOWN_SECONDS);
  private readonly mine = signal(false);
  private readonly lapping = signal(false);

  protected readonly outcomes = [
    { id: 'confirmed', label: 'Confirmar', tone: TONES.confirmed },
    { id: 'failed', label: 'Falhar', tone: TONES.failed },
    { id: 'expired', label: 'Expirar', tone: TONES.expired },
  ] as const;

  readonly chargeId = signal(CHARGE_ID);
  readonly status = signal<SimStatus>('pending');
  readonly events = signal<readonly ReceiptLine[]>([this.created()]);
  /** The choice that is on: it answers the click before the charge does. */
  readonly picked = signal<Outcome | null>(null);

  /** Every change of ending, so the page around the stage can take its color. */
  readonly statusChange = output<SimStatus>();

  readonly clock = computed(() => {
    const total = this.secondsLeft();
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  });

  /** What the receipt says while nobody decides. During the lap, the page does. */
  protected readonly prompt = computed(() =>
    this.lapping() || this.picked() ? '' : 'escolha o final',
  );

  /** The lap is silent: only what the visitor did is announced. */
  protected readonly spoken = computed(() => {
    const status = this.status();
    return this.mine() && status !== 'pending' ? ENDINGS[status].spoken : '';
  });

  constructor() {
    const host = inject(ElementRef).nativeElement as HTMLElement;
    const destroyRef = inject(DestroyRef);
    let observer: IntersectionObserver | undefined;

    afterNextRender(() => {
      if (prefersReducedMotion()) this.step = LAP.length;
      if (typeof IntersectionObserver === 'undefined') return;

      observer = new IntersectionObserver(
        ([entry]) => (entry.isIntersecting ? this.resume() : this.pause()),
        { threshold: 0.25 },
      );
      observer.observe(host);
    });

    destroyRef.onDestroy(() => {
      observer?.disconnect();
      this.clearTimers();
      this.stopCountdown();
    });
  }

  choose(outcome: Outcome): void {
    this.mine.set(true);
    this.lapping.set(false);
    this.clearTimers();
    this.picked.set(outcome);

    if (this.status() === 'pending') {
      this.settle(outcome);
      return;
    }
    this.open();
    this.later(() => this.settle(outcome), REOPENS);
  }

  private playLap(): void {
    const outcome = LAP[this.step];
    this.picked.set(outcome);
    this.settle(outcome);
    this.later(() => this.turnLap(), LAP_HOLDS);
  }

  /** On to the next ending of the lap. After the last, the charge stays open. */
  private turnLap(): void {
    this.step++;
    this.open();
    if (this.step < LAP.length) {
      this.picked.set(LAP[this.step]);
      this.later(() => this.playLap(), REOPENS);
      return;
    }
    this.lapping.set(false);
    this.picked.set(null);
    this.statusChange.emit('pending');
  }

  /**
   * Off screen nothing moves: the lap and the clock wait for whoever scrolled
   * away. What they chose does not: it ends at once, and they come back to it.
   */
  private pause(): void {
    if (this.mine()) this.finish();
    this.clearTimers();
    this.stopCountdown();
  }

  private resume(): void {
    const waiting = this.status() === 'pending';
    if (waiting) this.startCountdown();
    if (this.mine() || this.step >= LAP.length) return;

    this.lapping.set(true);
    this.later(() => (waiting ? this.playLap() : this.turnLap()), LAP_STARTS);
  }

  /** A new charge, waiting for its ending. */
  private open(): void {
    this.chargeId.set(newChargeId());
    this.events.set([this.created()]);
    this.status.set('pending');
    this.secondsLeft.set(COUNTDOWN_SECONDS);
    this.startCountdown();
  }

  private settle(outcome: Outcome): void {
    this.stopCountdown();
    this.status.set(outcome);
    this.statusChange.emit(outcome);
    this.print(`payment.${outcome}`, ENDINGS[outcome].note, TONES[outcome]);
    this.later(
      () => this.print('POST /seu-webhook', 'sua aplicação respondeu 200', 'neutral'),
      620,
    );
  }

  private print(name: string, note: string, tone: ReceiptLine['tone']): void {
    this.events.update((lines) => [...lines, this.line(name, note, tone)]);
  }

  private created(): ReceiptLine {
    return this.line('payment.created', `QR válido por ${CHARGE_MINUTES} min`, 'neutral');
  }

  private line(name: string, note: string, tone: ReceiptLine['tone']): ReceiptLine {
    const time = new Date().toLocaleTimeString('pt-BR', { hour12: false });
    return { id: ++this.sequence, name, note, tone, time };
  }

  /** Nobody decided in time: it expires, as a Pix charge does. */
  private startCountdown(): void {
    this.stopCountdown();
    this.countdown = setInterval(() => {
      this.secondsLeft.update((seconds) => seconds - 1);
      if (this.secondsLeft() > 0) return;
      this.picked.set('expired');
      this.settle('expired');
    }, 1000);
  }

  private stopCountdown(): void {
    if (this.countdown === null) return;
    clearInterval(this.countdown);
    this.countdown = null;
  }

  private later(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.set(id, fn);
  }

  /** Everything still to happen, now. One step may bring another. */
  private finish(): void {
    while (this.timers.size > 0) {
      const [[id, fn]] = this.timers;
      clearTimeout(id);
      this.timers.delete(id);
      fn();
    }
  }

  private clearTimers(): void {
    for (const id of this.timers.keys()) clearTimeout(id);
    this.timers.clear();
  }
}

const ID_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

function newChargeId(): string {
  const letters = Array.from(
    { length: 10 },
    () => ID_LETTERS[Math.floor(Math.random() * ID_LETTERS.length)],
  );
  return `pay_${letters.join('')}`;
}
