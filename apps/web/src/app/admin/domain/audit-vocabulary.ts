import type { StoreLiveStatus } from './store';
import type { Tone } from '../ui/tone';
import { LIVE_STATUS_LABEL } from './live-status';
import { COMMERCIAL_TERMS_METHODS, paymentMethodLabel, type PaymentMethod } from './api-contracts';
import { DISPUTE_STATUS_LABEL, type DisputeStatus } from './dispute';
import {
  SUSPICION_STATUS_LABEL,
  SUSPICION_TYPE_VIEW,
  type SuspicionStatus,
  type SuspicionType,
} from './suspicion';

/**
 * O vocabulário da trilha.
 *
 * Uma trilha que só existe no banco é um log; uma que aparece na tela como JSON
 * cru é o mesmo log com mais passos. Este arquivo é o que traduz uma linha
 * gravada pelo backend para uma frase — e ele degrada em vez de mentir: ação
 * desconhecida vira o próprio código, campo desconhecido vira `chave: valor`.
 */
interface ActionSpec {
  readonly label: string;
  readonly tone: Tone;
}

const ACTIONS: Readonly<Record<string, ActionSpec>> = {
  'operator.login': { label: 'Entrou na mesa', tone: 'neutral' },
  'operator.logout': { label: 'Saiu da mesa', tone: 'neutral' },
  'store.live_approved': { label: 'Aprovou LIVE', tone: 'ok' },
  'store.live_rejected': { label: 'Rejeitou LIVE', tone: 'bad' },
  'store.live_suspended': { label: 'Suspendeu LIVE', tone: 'bad' },
  'store.commercial_terms_changed': { label: 'Mudou condição comercial', tone: 'warn' },
  'store.investigated': { label: 'Abriu para investigar', tone: 'neutral' },
  'store.suspicion_confirmed': { label: 'Confirmou Suspeita', tone: 'bad' },
  'store.suspicion_dismissed': { label: 'Descartou Suspeita', tone: 'neutral' },
  'store.dispute_won': { label: 'Decidiu Disputa: ganha', tone: 'ok' },
  'store.dispute_lost': { label: 'Decidiu Disputa: perdida', tone: 'bad' },
};

export function actionLabel(action: string): string {
  return ACTIONS[action]?.label ?? action;
}

export function actionTone(action: string): Tone {
  return ACTIONS[action]?.tone ?? 'neutral';
}

/** Uma diferença entre o antes e o depois, já em português e já formatada. */
export interface ReadableChange {
  field: string;
  before: string;
  after: string;
}

const FIELD_LABEL: Readonly<Record<string, string>> = {
  liveStatus: 'Habilitação LIVE',
  feePercent: 'Taxa variável',
  feeFixed: 'Taxa fixa',
  releaseDays: 'Prazo de liberação',
  // As linhas de antes da condição por método, que a trilha guarda para sempre.
  settlementDays: 'Prazo de liberação',
  suspicionId: 'Suspeita',
  type: 'Tipo',
  verdict: 'Veredito',
  disputeStatus: 'Status da Disputa',
  disputeId: 'Disputa',
  paymentId: 'Pagamento',
  environment: 'Ambiente',
  amount: 'Valor',
};

/**
 * Traduz um par before/after para linhas legíveis.
 *
 * Percorre a união das chaves dos dois lados: um campo que só existe depois
 * (ou só antes) é uma mudança, e sumir dela seria esconder exatamente o que a
 * trilha existe para mostrar. Campos iguais dos dois lados não entram —
 * `store.commercial_terms_changed` grava a condição inteira sempre, e listar o
 * que não mudou afogaria o que mudou.
 *
 * Essa ação grava uma linha por método, e cada uma se abre nos campos dela, com
 * o método no rótulo: "Pix · Taxa variável". Antes da condição por método, a
 * mesma ação gravava os três campos soltos, e eles continuam sem método.
 */
export function readableChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): ReadableChange[] {
  if (!before && !after) return [];

  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];

  return keys.flatMap((key) => {
    const [from, to] = [before?.[key], after?.[key]];
    const [fromTerms, toTerms] = [methodTerms(key, from), methodTerms(key, to)];

    return fromTerms && toTerms
      ? changesOf(fromTerms, toTerms, `${paymentMethodLabel(key as PaymentMethod)} · `)
      : changesOf({ [key]: from }, { [key]: to });
  });
}

/** Os campos que mudaram entre dois objetos rasos, com o prefixo no rótulo. */
function changesOf(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix = '',
): ReadableChange[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !isSame(before[key], after[key]))
    .map((key) => ({
      field: `${prefix}${FIELD_LABEL[key] ?? key}`,
      before: formatValue(key, before[key]),
      after: formatValue(key, after[key]),
    }));
}

/**
 * A linha de um método num dos lados. Ausente, ela é vazia: um método que só
 * existe depois é uma mudança. `null` quando a chave não é de método, ou quando
 * o valor não tem a forma de uma linha e por isso aparece como veio.
 */
function methodTerms(key: string, value: unknown): Record<string, unknown> | null {
  if (!(COMMERCIAL_TERMS_METHODS as readonly string[]).includes(key)) return null;
  if (value === undefined || value === null) return {};
  return typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isSame(a: unknown, b: unknown): boolean {
  return a === b || (a === undefined && b === undefined);
}

function formatValue(key: string, value: unknown): string {
  if (value === undefined || value === null) return '—';

  switch (key) {
    case 'liveStatus':
      return LIVE_STATUS_LABEL[value as StoreLiveStatus] ?? asText(value);
    case 'feePercent':
      return `${asText(value)}%`;
    case 'feeFixed':
    case 'amount':
      return formatCents(value);
    case 'releaseDays':
    case 'settlementDays':
      return `${asText(value)} ${value === 1 ? 'dia' : 'dias'}`;
    case 'type':
      return SUSPICION_TYPE_VIEW[value as SuspicionType]?.label ?? asText(value);
    case 'verdict':
      // A trilha grava o veredito já como status da Suspeita.
      return SUSPICION_STATUS_LABEL[value as SuspicionStatus] ?? asText(value);
    case 'disputeStatus':
      return DISPUTE_STATUS_LABEL[value as DisputeStatus] ?? asText(value);
    default:
      return asText(value);
  }
}

/**
 * O valor como texto. Objeto e array viram JSON: um campo conhecido que chega
 * num formato inesperado aparece como veio, e não como `[object Object]`. O
 * `before`/`after` da trilha vem de JSON, então símbolo e função não chegam
 * aqui; se chegassem, `JSON.stringify` devolveria `undefined`.
 */
function asText(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    default:
      return JSON.stringify(value) ?? '—';
  }
}

function formatCents(value: unknown): string {
  const cents = Number(value);
  if (!Number.isFinite(cents)) return String(value);

  // `toLocaleString` separa o símbolo com espaço inquebrável; para o leitor é
  // o mesmo espaço, e um espaço comum é o que dá para comparar em um teste.
  return (cents / 100)
    .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    .replace(/\u00a0/g, ' ');
}
