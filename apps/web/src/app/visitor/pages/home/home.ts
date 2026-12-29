import { Component, DestroyRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { applyNightChrome } from '../../ui/night-chrome';
import { ApiShowcase } from '../../ui/api-showcase/api-showcase';
import { CardPile } from '../../ui/card-pile/card-pile';
import { DisputeBalance } from '../../ui/dispute-balance/dispute-balance';
import { PaymentSimulator, SimStatus } from '../../ui/payment-simulator/payment-simulator';
import { RiskDesk } from '../../ui/risk-desk/risk-desk';
import { Scenario, ScenarioList } from '../../ui/scenario-list/scenario-list';
import { ScrollWords } from '../../ui/scroll-words/scroll-words';
import { SiteFooter } from '../../ui/site-footer/site-footer';
import { EVENT_EXAMPLES, REPLAY_SAMPLE, excerpt } from '../../domain/api-examples';
import { LINKS } from '../../domain/links';
import { MOODS, blobPath } from '../../motion/blob';
import { Magnetic } from '../../motion/magnetic';

/** A página toma a cor do desfecho escolhido no simulador. */
const ACCENTS: Record<SimStatus, string> = {
  idle: 'var(--color-bone)',
  pending: 'var(--color-bone)',
  confirmed: 'var(--color-ok-bright)',
  failed: 'var(--color-bad-bright)',
  expired: 'var(--color-warn-bright)',
};

/** A última linha do título: como a cobrança terminou, ou a promessa enquanto não termina. */
const ENDINGS: Record<SimStatus, string> = {
  idle: 'como você mandar.',
  pending: 'como você mandar.',
  confirmed: 'confirmado.',
  failed: 'recusado.',
  expired: 'expirado.',
};

/** Para onde cada letra de "Quebre" voa no hover: [x, y, giro]. */
const SHARDS: readonly (readonly [number, number, number])[] = [
  [-8, -16, -14],
  [5, 12, 10],
  [-4, -22, -7],
  [9, 8, 16],
  [-12, 14, -11],
  [6, -12, 8],
];

@Component({
  selector: 'app-home',
  imports: [
    RouterLink,
    Magnetic,
    ApiShowcase,
    CardPile,
    DisputeBalance,
    PaymentSimulator,
    RiskDesk,
    ScenarioList,
    ScrollWords,
    SiteFooter,
  ],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  // ── Estado que pinta a página ─────────────────────────────────────────────
  protected readonly status = signal<SimStatus>('idle');
  protected readonly accent = computed(() => ACCENTS[this.status()]);
  protected readonly ending = computed(() => ENDINGS[this.status()]);
  protected readonly endingWords = computed(() =>
    this.ending()
      .split(' ')
      .map((word) => Array.from(word)),
  );
  /** Cada final possível, em palavras: a medida do espaço que a linha reserva. */
  protected readonly endingRooms = [...new Set(Object.values(ENDINGS))].map((text) =>
    text.split(' '),
  );

  // ── Navegação ─────────────────────────────────────────────────────────────
  protected readonly scrolled = signal(false);
  protected readonly navHidden = signal(false);
  protected readonly menuOpen = signal(false);

  protected readonly navLinks = [
    { href: '#simulador', label: 'Simulador' },
    { href: '#cenarios', label: 'Cenários' },
    { href: '#cartao', label: 'Cartão' },
    { href: '#disputa', label: 'Disputa' },
    { href: '#mesa', label: 'Mesa' },
    { href: '#api', label: 'API' },
  ] as const;
  protected readonly links = LINKS;

  /** A marca: um organismo pequeno, parado, na cor da página. */
  protected readonly mark = blobPath(MOODS.confirmed, 0.8, 11);

  // ── Conteúdo ──────────────────────────────────────────────────────────────
  protected readonly lead = ['Todo', 'pagamento', 'termina'];

  protected readonly manifesto =
    'HockPay é um gateway de pagamento *simulado.* Você cria a cobrança, no Pix ou no cartão, e ' +
    'escolhe o final: *confirmada,* *recusada* ou *expirada.* Webhook, taxa e saldo reagem. ' +
    'O dinheiro é que *não* *existe.*';

  /** No manifesto, cada final tem a cor que ele dá à página. */
  protected readonly manifestoTones = {
    confirmada: 'ok',
    recusada: 'bad',
    expirada: 'warn',
  } as const;

  protected readonly scenarios: readonly Scenario[] = [
    {
      action: 'confirm',
      state: 'Confirmado',
      tone: 'ok',
      event: EVENT_EXAMPLES.confirmed.type,
      validates: 'Liberação de acesso, recibo, saldo e fechamento do pedido.',
      payload: excerpt(EVENT_EXAMPLES.confirmed),
    },
    {
      action: 'fail',
      state: 'Recusado',
      tone: 'bad',
      event: EVENT_EXAMPLES.failed.type,
      validates: 'Mensagem de erro, nova tentativa e carrinho intacto.',
      payload: excerpt(EVENT_EXAMPLES.failed),
    },
    {
      action: 'expire',
      state: 'Expirado',
      tone: 'warn',
      event: EVENT_EXAMPLES.expired.type,
      validates: 'Timer, tela de expiração e geração de uma nova cobrança.',
      payload: excerpt(EVENT_EXAMPLES.expired),
    },
    {
      action: 'replay',
      state: 'Idempotente',
      tone: 'neutral',
      event: 'nenhum evento novo',
      validates: 'Mesma Idempotency-Key devolve o mesmo Payment, nunca dois.',
      payload: REPLAY_SAMPLE,
    },
  ];

  protected readonly shards = Array.from('Quebre', (ch, i) => ({
    ch,
    x: `${SHARDS[i][0]}px`,
    y: `${SHARDS[i][1]}px`,
    r: `${SHARDS[i][2]}deg`,
  }));

  constructor() {
    const destroyRef = inject(DestroyRef);
    let lastY = 0;

    const onScroll = () => {
      const y = window.scrollY;
      this.scrolled.set(y > 12);
      if (Math.abs(y - lastY) > 6) {
        this.navHidden.set(y > lastY && y > 160 && !this.menuOpen());
        lastY = y;
      }
    };

    applyNightChrome();

    afterNextRender(() => {
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
    });

    destroyRef.onDestroy(() => window.removeEventListener('scroll', onScroll));
  }

  protected toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }
}
