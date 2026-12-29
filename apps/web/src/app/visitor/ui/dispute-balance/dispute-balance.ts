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
  Entry,
  STATEMENTS,
  balanceAt,
} from '../../domain/dispute-story';
import { LINKS } from '../../domain/links';
import { money } from '../../domain/money';
import { clamp, prefersReducedMotion } from '../../motion/motion';
import { handFocus } from '../hand-focus';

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
  lost: 'O comprador levou.\nAs próximas liberações cobrem o que falta.',
  overdue: `Ninguém respondeu em ${DISPUTE_RESPONSE_DAYS} dias.\nDisputa sem resposta é disputa perdida.`,
};

/**
 * A Disputa seen from the store's balance. One line across the page is zero:
 * the amount stands on it, and sinks under it when the Disputa opens. It opens
 * by itself, as it does in the product; how it ends is up to the visitor.
 */
@Component({
  selector: 'app-dispute-balance',
  templateUrl: './dispute-balance.html',
  styleUrl: './dispute-balance.css',
})
export class DisputeBalance {
  private readonly stageRef = viewChild.required<ElementRef<HTMLElement>>('sea');
  private readonly controls = viewChild.required<ElementRef<HTMLElement>>('controls');
  private readonly focusNext = handFocus(this.controls);
  private readonly shown = signal<Balance>(balanceAt('approved'));
  private frame = 0;

  protected readonly links = LINKS;
  protected readonly fee = money(DISPUTE_FEE);
  protected readonly stage = signal<DisputeStage>('approved');
  protected readonly tale = computed(() => TALES[this.stage()]);
  protected readonly closed = computed(() => !['approved', 'open'].includes(this.stage()));

  protected readonly endings = [
    { stage: 'won', label: 'Ganhar', tone: 'ok' },
    { stage: 'lost', label: 'Perder', tone: 'bad' },
    { stage: 'overdue', label: 'Deixar vencer', tone: 'warn' },
  ] as const;

  /** Three lines from the start: the ones still to come only hold the room. */
  protected readonly statement = computed(() => {
    const entries = STATEMENTS[this.stage()];
    return STATEMENTS.won.map((room, i) => ({ entry: entries[i] ?? room, posted: i in entries }));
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
    let observer: IntersectionObserver | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    afterNextRender(() => {
      if (typeof IntersectionObserver === 'undefined') {
        this.go('open');
        return;
      }
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting) return;
          observer?.disconnect();
          timer = setTimeout(() => this.go('open'), OPENS_AFTER);
        },
        { threshold: 0.6 },
      );
      observer.observe(this.stageRef().nativeElement);
    });

    destroyRef.onDestroy(() => {
      observer?.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(this.frame);
    });
  }

  protected choose(stage: DisputeStage): void {
    this.go(stage);
    this.focusNext();
  }

  protected amountOf(entry: Entry): string {
    const moved = entry.available || entry.blocked;
    return (moved > 0 ? '+' : '') + money(moved);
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
