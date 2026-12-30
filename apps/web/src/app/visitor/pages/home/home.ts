import { Component, afterNextRender, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { keepPlace } from '../../ui/keep-place';
import { applyNightChrome } from '../../ui/night-chrome';
import { ApiShowcase } from '../../ui/api-showcase/api-showcase';
import { CardPile } from '../../ui/card-pile/card-pile';
import { DisputeBalance } from '../../ui/dispute-balance/dispute-balance';
import { OpeningLink } from '../../ui/opening-link/opening-link';
import { OutLink } from '../../ui/out-link/out-link';
import { PanelShot } from '../../ui/panel-shot/panel-shot';
import { PaymentSimulator, SimStatus } from '../../ui/payment-simulator/payment-simulator';
import { RiskDesk } from '../../ui/risk-desk/risk-desk';
import { Scenario, ScenarioList } from '../../ui/scenario-list/scenario-list';
import { SectionHref } from '../../ui/section-href';
import { Seen } from '../../ui/seen';
import { SiteFooter } from '../../ui/site-footer/site-footer';
import { SiteNav } from '../../ui/site-nav/site-nav';
import { StartLink } from '../../ui/start-link/start-link';
import { StuckNotice } from '../../ui/stuck-notice/stuck-notice';
import { wayIn } from '../../ui/way-in';
import {
  EVENT_EXAMPLES,
  NODE_NEEDED,
  REPLAY_CALL,
  REPLAY_SAMPLE,
  SIMULATE_CALLS,
  TEST_DOCUMENT,
  excerpt,
} from '../../domain/api-examples';
import { BUYER_SCREENS } from '../../domain/buyer-screens';
import { LINKS } from '../../domain/links';

/** A página toma a cor do desfecho escolhido no simulador. */
const ACCENTS: Record<SimStatus, string> = {
  pending: 'var(--color-bone)',
  confirmed: 'var(--color-ok-bright)',
  failed: 'var(--color-bad-bright)',
  expired: 'var(--color-warn-bright)',
};

/** A última linha do título: como a cobrança terminou, ou a promessa enquanto não termina. */
const ENDINGS: Record<SimStatus, string> = {
  pending: 'como você mandar.',
  confirmed: 'confirmado.',
  failed: 'em falha.',
  expired: 'expirado.',
};

/** Onde cada letra de "Quebre" para depois que a palavra se quebra: [x, y, giro], em em e graus. */
const SHARDS: readonly (readonly [number, number, number])[] = [
  [-0.04, -0.05, -9],
  [0.01, 0.07, 6],
  [0.02, -0.1, -8],
  [0.05, 0.05, 9],
  [0.08, -0.07, -7],
  [0.1, 0.08, 13],
];

@Component({
  selector: 'app-home',
  imports: [
    RouterLink,
    ApiShowcase,
    CardPile,
    DisputeBalance,
    OpeningLink,
    OutLink,
    PanelShot,
    PaymentSimulator,
    RiskDesk,
    ScenarioList,
    SectionHref,
    Seen,
    SiteFooter,
    SiteNav,
    StartLink,
    StuckNotice,
  ],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  // ── Estado que pinta a página ─────────────────────────────────────────────
  protected readonly status = signal<SimStatus>('pending');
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

  protected readonly navLinks = [
    { id: 'cenarios', label: 'Cenários' },
    { id: 'cartao', label: 'Cartão' },
    { id: 'disputa', label: 'Disputa' },
    { id: 'mesa', label: 'Operador' },
    { id: 'api', label: 'API' },
  ] as const;
  protected readonly links = LINKS;
  protected readonly way = wayIn();
  protected readonly testDocument = TEST_DOCUMENT;
  protected readonly node = NODE_NEEDED;

  // ── Conteúdo ──────────────────────────────────────────────────────────────
  protected readonly lead = ['Todo', 'pagamento', 'termina'];

  protected readonly scenarios: readonly Scenario[] = [
    {
      state: 'Confirmado',
      tone: 'ok',
      asks: 'O pedido é liberado, e uma vez só?',
      sent: { label: 'Você chama', code: SIMULATE_CALLS.confirmed },
      seen: BUYER_SCREENS.confirmed,
      got: { label: 'Chega no seu webhook', code: excerpt(EVENT_EXAMPLES.confirmed) },
    },
    {
      state: 'Falhou',
      tone: 'bad',
      asks: 'O pedido continua aberto para outra tentativa?',
      sent: { label: 'Você chama', code: SIMULATE_CALLS.failed },
      seen: BUYER_SCREENS.failed,
      got: { label: 'Chega no seu webhook', code: excerpt(EVENT_EXAMPLES.failed) },
    },
    {
      state: 'Expirado',
      tone: 'warn',
      asks: 'O item volta para o estoque?',
      sent: { label: 'Você chama', code: SIMULATE_CALLS.expired },
      seen: BUYER_SCREENS.expired,
      got: { label: 'Chega no seu webhook', code: excerpt(EVENT_EXAMPLES.expired) },
    },
    {
      state: 'Repetido',
      tone: 'neutral',
      asks: 'Dois cliques em pagar criam uma cobrança só?',
      sent: { label: 'Você chama de novo, com a mesma Idempotency-Key', code: REPLAY_CALL },
      got: { label: 'Volta a mesma resposta, e nenhum webhook', code: REPLAY_SAMPLE },
    },
  ];

  protected readonly shards = Array.from('Quebre', (ch, i) => ({
    ch,
    x: `${SHARDS[i][0]}em`,
    y: `${SHARDS[i][1]}em`,
    r: `${SHARDS[i][2]}deg`,
  }));

  constructor() {
    applyNightChrome();
    keepPlace();
    afterNextRender(() => fetchEntryScreens());
  }
}

/** Login and register come along once the page is up: the click finds them here, network or not. */
function fetchEntryScreens(): void {
  setTimeout(() => {
    void Promise.allSettled([import('../login/login'), import('../register/register')]);
  }, 1500);
}
