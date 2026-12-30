import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  Balance,
  DISPUTED_AMOUNT,
  DISPUTE_FEE,
  DISPUTE_RESPONSE_DAYS,
  DisputeStage,
  STATEMENTS,
  balanceAt,
} from '../../domain/dispute-story';
import { LINKS } from '../../domain/links';
import { money } from '../../domain/money';
import { clamp, prefersReducedMotion } from '../../motion/motion';
import { freshPress } from '../fresh-press';
import { handFocus } from '../hand-focus';
import { OutLink } from '../out-link/out-link';

/** Long enough to read the balance before the Disputa takes it. */
const OPENS_AFTER = 1300;
const FLOW = 1500;

const BEFORE = balanceAt('approved').available;
const LOWEST = balanceAt('open').available;
const WON = balanceAt('won').available;

/** Two sentences each, one per line. */
const TALES: Readonly<Record<DisputeStage, string>> = {
  approved: `Compra de ${money(DISPUTED_AMOUNT)} aprovada.\nO comprador ainda não reclamou.`,
  open: `Você tem ${DISPUTE_RESPONSE_DAYS} dias para responder.\nEscolha como termina.`,
  won: 'A compra era legítima.\nO valor voltou, a tarifa não.',
  lost: 'O comprador levou.\nO que falta sai do que você tem a receber.',
  overdue: `Ninguém respondeu em ${DISPUTE_RESPONSE_DAYS} dias.\nDisputa sem resposta é disputa perdida.`,
};

/**
 * A Disputa seen from the store's balance. One line across the page is zero:
 * the amount stands on it, and sinks under it when the Disputa opens. It opens
 * by itself, as it does in the product; how it ends is up to the visitor.
 */
@Component({
  selector: 'app-dispute-balance',
  imports: [OutLink],
  templateUrl: './dispute-balance.html',
  styleUrl: './dispute-balance.css',
})
export class DisputeBalance {
  private readonly stageRef = viewChild.required<ElementRef<HTMLElement>>('sea');
  private readonly controls = viewChild.required<ElementRef<HTMLElement>>('controls');
  private readonly focusNext = handFocus(this.controls);
  /** "Recomeçar" lands where the ending was pressed, and the endings where it was. */
  private readonly fresh = freshPress();
  private readonly shown = signal<Balance>(balanceAt('approved'));
  private frame = 0;
  private opening: ReturnType<typeof setTimeout> | undefined;

  protected readonly links = LINKS;
  protected readonly fee = money(DISPUTE_FEE);
  protected readonly stage = signal<DisputeStage>('approved');
  protected readonly tale = computed(() => TALES[this.stage()]);
  protected readonly closed = computed(() => !['approved', 'open'].includes(this.stage()));

  protected readonly endings = [
    { stage: 'won', label: 'Ganhar', tone: 'ok' },
    { stage: 'lost', label: 'Perder', tone: 'bad' },
    { stage: 'overdue', label: 'Não responder', tone: 'warn' },
  ] as const;

  /** Three lines from the start, ruled and blank until each one is posted. */
  protected readonly statement = computed(() => {
    const entries = STATEMENTS[this.stage()];
    return STATEMENTS.won.map((_, i) => {
      const entry = entries[i];
      return entry
        ? { ...entry, available: moved(entry.available), blocked: moved(entry.blocked) }
        : null;
    });
  });
  protected readonly before = {
    available: money(BEFORE),
    blocked: money(balanceAt('approved').blocked),
  };
  protected readonly now = computed(() => {
    const { available, blocked } = balanceAt(this.stage());
    return { available: money(available), blocked: money(blocked) };
  });

  /** At this size the sign needs a hair of space, or it touches the R. */
  protected readonly available = computed(() =>
    money(Math.round(this.shown().available)).replace('−', '−\u200A'),
  );
  protected readonly blocked = computed(() => money(Math.round(this.shown().blocked)));
  protected readonly holding = computed(() => this.stage() === 'open');
  protected readonly buoyancy = computed(() => buoyancy(this.shown().available));

  /** What a screen reader hears, once per change; the rolling digits stay silent. */
  protected readonly spoken = computed(() => {
    const { available, blocked } = balanceAt(this.stage());
    return `Disponível ${money(available)}, bloqueado ${money(blocked)}. ${this.tale()}`;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    let observers: readonly IntersectionObserver[] = [];
    const leave = () => observers.forEach((observer) => observer.disconnect());

    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') {
        this.go('open');
        return;
      }
      const seen = ([entry]: readonly IntersectionObserverEntry[]) => {
        if (!entry.isIntersecting) return;
        leave();
        this.openSoon();
      };
      observers = [
        // All of it on screen, wherever that is.
        new IntersectionObserver(seen, { threshold: 1 }),
        // Or in the upper half of the window: a zoomed one shows less than the scene, and
        // a jump may never stop with it right in the middle.
        new IntersectionObserver(seen, { rootMargin: '0px 0px -50% 0px' }),
      ];
      observers.forEach((observer) => observer.observe(this.stageRef().nativeElement));
    });

    destroyRef.onDestroy(() => {
      leave();
      clearTimeout(this.opening);
      cancelAnimationFrame(this.frame);
    });
  }

  protected choose(stage: DisputeStage): void {
    if (!this.fresh()) return;
    this.go(stage);
    this.focusNext();
  }

  /** Back to the balance of before, to watch it sink again and end some other way. */
  protected restart(): void {
    if (!this.fresh()) return;
    // Before the stage changes: this focus is ours, and not a reader who just got here.
    this.controls().nativeElement.focus({ preventScroll: true });
    cancelAnimationFrame(this.frame);
    this.stage.set('approved');
    this.shown.set(balanceAt('approved'));
    this.openSoon();
  }

  /**
   * The ways out only exist once there is a Disputa. The place they will take stops the
   * keyboard until then, and the next Tab would walk past it: reaching it opens the
   * Disputa at once, and gets the first one.
   */
  protected openNow(): void {
    if (this.stage() !== 'approved') return;
    clearTimeout(this.opening);
    this.opening = undefined;
    this.go('open');
    if (document.activeElement === this.controls().nativeElement) this.focusNext();
  }

  private openSoon(): void {
    if (this.opening !== undefined || this.stage() !== 'approved') return;
    this.opening = setTimeout(() => this.openNow(), OPENS_AFTER);
  }

  private go(stage: DisputeStage): void {
    this.stage.set(stage);
    this.flowTo(balanceAt(stage));
  }

  private flowTo(to: Balance): void {
    cancelAnimationFrame(this.frame);
    if (prefersReducedMotion()) {
      this.shown.set(to);
      return;
    }

    const from = this.shown();
    const start = performance.now();
    const step = (now: number) => {
      const t = clamp((now - start) / FLOW, 0, 1);
      this.shown.set(t < 1 ? mix(from, to, ease(t)) : to);
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}

/** What an entry did to a balance, signed. */
function moved(cents: number): string {
  return (cents > 0 ? '+' : '') + money(cents);
}

/** Where the amount floats: 1 stands on the line, 0 hangs under it, and zero is halfway. */
function buoyancy(available: number): number {
  return available >= 0
    ? 0.5 + 0.5 * clamp(available / Math.min(BEFORE, WON), 0, 1)
    : 0.5 - 0.5 * clamp(available / LOWEST, 0, 1);
}

function mix(from: Balance, to: Balance, t: number): Balance {
  return {
    available: from.available + (to.available - from.available) * t,
    blocked: from.blocked + (to.blocked - from.blocked) * t,
  };
}

function ease(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
}
