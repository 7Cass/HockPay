import {
  Component,
  DOCUMENT,
  ElementRef,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import {
  CHARGE_SAMPLE,
  DEMO,
  EVENT_EXAMPLES,
  EndingVerb,
  KEY_SAMPLE,
  NODE_NEEDED,
  OPERATOR_SAMPLE,
  PORTS,
  RESTART_SAMPLE,
  SETUP_SAMPLE,
  SIGNATURE_SAMPLE,
  endingSample,
} from '../../domain/api-examples';
import { LINKS } from '../../domain/links';
import { money } from '../../domain/money';
import { apiPulse } from '../api-pulse';
import { handFocus } from '../hand-focus';
import { CodeBlock } from '../code-block/code-block';
import { OutLink } from '../out-link/out-link';
import { runsHere } from '../runs-here';
import { SendLink } from '../send-link/send-link';
import { WayIn, wayIn } from '../way-in';

interface Ending {
  readonly verb: EndingVerb;
  readonly label: string;
  readonly status: string;
  readonly tone: 'ok' | 'bad' | 'warn';
}

interface Door {
  readonly href: string;
  readonly says: string;
  readonly note: string;
  /** Whether it leads somewhere already, or only once the first step is done. */
  readonly open: boolean;
}

/** What the second step opens in another tab. */
const DOORS: Readonly<Record<WayIn, Door>> = {
  'sign-up': {
    href: '/register',
    says: 'Criar sandbox em outra aba',
    note: 'Esta continua aqui, com os próximos passos.',
    open: true,
  },
  panel: {
    href: '/dashboard',
    says: 'Abrir o painel em outra aba',
    note: 'Esta continua aqui, com os próximos passos.',
    open: true,
  },
  'bring-up': {
    href: '/register',
    says: 'Criar sandbox em outra aba',
    note: 'Primeiro o passo 1: a API ainda não está no ar.',
    open: false,
  },
  elsewhere: {
    href: LINKS.localSignUp,
    says: 'Abrir localhost:4200 em outra aba',
    note: 'No seu computador, depois do passo 1, o cadastro fica em localhost:4200/register.',
    open: false,
  },
};

/**
 * From the clone to a webhook you can trust, in five steps, and the way to the
 * operator's desk after them. Each one carries what it takes: a command, a button,
 * a function. Pasted in order, they work.
 */
@Component({
  selector: 'app-api-showcase',
  imports: [CodeBlock, OutLink, SendLink],
  templateUrl: './api-showcase.html',
  styleUrl: './api-showcase.css',
})
export class ApiShowcase {
  protected readonly links = LINKS;
  /** The address, when it is this very computer: the project is already on it. */
  protected readonly here = runsHere() ? inject(DOCUMENT).location.host : '';
  /** And whether its API is up, or nothing while it does not say. */
  protected readonly up = apiPulse();
  protected readonly way = wayIn();
  protected readonly door = computed(() => DOORS[this.way()]);
  protected readonly node = NODE_NEEDED;
  protected readonly ports = new Intl.ListFormat('pt-BR').format(PORTS.map(String));
  protected readonly demo = DEMO;

  /** On a phone, away from the project, what comes after the first step is only a list. */
  protected readonly ahead = signal(false);
  private readonly steps = viewChild.required<ElementRef<HTMLElement>>('steps');
  private readonly focusSecond = handFocus(this.steps, '#conta .title');

  /** Said out loud when the API comes up: the page promises to notice it by itself. */
  protected readonly news = linkedSignal<boolean | null, string>({
    source: this.up,
    computation: (up, before) =>
      up && before?.source === false ? 'A API respondeu. O passo 1 está feito.' : '',
  });

  protected readonly setup = SETUP_SAMPLE;
  protected readonly restart = RESTART_SAMPLE;
  protected readonly key = KEY_SAMPLE;
  protected readonly charge = CHARGE_SAMPLE;
  protected readonly signature = SIGNATURE_SAMPLE;
  protected readonly operator = OPERATOR_SAMPLE;
  protected readonly price = money(EVENT_EXAMPLES.confirmed.data.amount);

  /** The same three endings as on top of the page, now as a command to paste. */
  protected readonly endings: readonly Ending[] = [
    { verb: 'confirm', label: 'Confirmar', status: 'CONFIRMED', tone: 'ok' },
    { verb: 'fail', label: 'Falhar', status: 'FAILED', tone: 'bad' },
    { verb: 'expire', label: 'Expirar', status: 'EXPIRED', tone: 'warn' },
  ];
  protected readonly picked = signal(this.endings[0]);
  protected readonly ending = computed(() => endingSample(this.picked().verb));

  /** What the terminal prints, to the letter. */
  protected readonly charged = { status: '201', says: 'PENDING' };
  protected readonly ended = computed(() => ({ status: '200', says: this.picked().status }));

  protected lookAhead(): void {
    this.ahead.set(true);
    this.focusSecond();
  }
}
