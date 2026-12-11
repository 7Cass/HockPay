import type { DisputeReason, DisputeStatus, PaymentDisputeSummary } from './api-contracts';
import type { Tone } from './tone';

/**
 * A Disputa como o lojista a lê (docs/adr/0015).
 *
 * A API guarda códigos (`OPEN`, `fraudulent`); quem traduz é quem mostra. O
 * vocabulário mora aqui, e não no `tone.ts` geral, porque `OPEN` de uma
 * Disputa é "Aberta" e pede resposta — um `OPEN` genérico no mapa de todos
 * os status mudaria a cor de qualquer outra coisa aberta no console.
 */

const STATUS_LABELS: Readonly<Record<DisputeStatus, string>> = {
  OPEN: 'Aberta',
  UNDER_REVIEW: 'Em análise',
  WON: 'Ganha',
  LOST: 'Perdida',
};

/** Aberta pede ação do lojista; em análise espera a decisão de outro. */
const STATUS_TONES: Readonly<Record<DisputeStatus, Tone>> = {
  OPEN: 'warn',
  UNDER_REVIEW: 'neutral',
  WON: 'ok',
  LOST: 'bad',
};

const REASON_LABELS: Readonly<Record<DisputeReason, string>> = {
  fraudulent: 'Fraude',
  product_not_received: 'Produto não recebido',
  product_unacceptable: 'Produto diferente do anunciado',
  duplicate: 'Cobrança duplicada',
};

export const DISPUTE_STATUS_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Todos os status' },
  ...(Object.keys(STATUS_LABELS) as DisputeStatus[]).map((value) => ({
    value,
    label: STATUS_LABELS[value],
  })),
];

export function disputeStatusLabel(status: string): string {
  return STATUS_LABELS[status as DisputeStatus] ?? status;
}

export function disputeStatusTone(status: string): Tone {
  return STATUS_TONES[status as DisputeStatus] ?? 'neutral';
}

export function disputeReasonLabel(reason: string): string {
  return REASON_LABELS[reason as DisputeReason] ?? reason;
}

/** O texto da Evidencia: obrigatório, até 2.000 caracteres (o limite da API). */
export const EVIDENCE_TEXT_MAX = 2000;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * Quanto falta para o Prazo de resposta, numa frase.
 *
 * Só a Disputa aberta tem prazo correndo: respondida, o prazo já não é do
 * lojista; fechada, não há mais prazo nenhum.
 */
export function deadlineLabel(
  dispute: { status: string; respondBy: string },
  now: number = Date.now(),
): string {
  if (dispute.status === 'UNDER_REVIEW') return 'Respondida';
  if (dispute.status !== 'OPEN') return '—';

  const left = new Date(dispute.respondBy).getTime() - now;
  if (left <= 0) return 'Prazo vencido';
  if (left >= DAY) {
    const days = Math.floor(left / DAY);
    return days === 1 ? '1 dia' : `${days} dias`;
  }
  if (left >= HOUR) return `${Math.floor(left / HOUR)} h`;
  return 'menos de 1 h';
}

/**
 * O lojista ainda pode responder: a Disputa está aberta e o Prazo de resposta
 * não passou. Vencido, a API recusa a Evidência (`DISPUTE_NOT_OPEN`) mesmo
 * antes de o job encerrar a Disputa como perdida.
 */
export function canAnswerDispute(
  dispute: { status: string; respondBy: string },
  now: number = Date.now(),
): boolean {
  return dispute.status === 'OPEN' && new Date(dispute.respondBy).getTime() > now;
}

/** O prazo aperta quando falta menos de um dia. */
export function deadlineTone(
  dispute: { status: string; respondBy: string },
  now: number = Date.now(),
): Tone | null {
  if (dispute.status !== 'OPEN') return null;
  return new Date(dispute.respondBy).getTime() - now < DAY ? 'bad' : 'warn';
}

/**
 * Simular o desfecho é coisa de TEST, e só de uma Disputa ainda em aberto:
 * a API responde 409 a uma fechada e recusa a simulação em LIVE.
 */
export function canSimulateDispute(status: string, isLive: boolean): boolean {
  return !isLive && (status === 'OPEN' || status === 'UNDER_REVIEW');
}

/**
 * Por que a Disputa impede o estorno, ou `null` quando não impede.
 *
 * Aberta ou em análise, o valor já está retido: estornar devolveria o mesmo
 * dinheiro duas vezes. Perdida, ele já saiu de vez. Ganha, o estorno volta a
 * valer sobre o que não foi estornado.
 */
export function disputeRefundBlocker(dispute?: PaymentDisputeSummary | null): string | null {
  switch (dispute?.status) {
    case 'OPEN':
    case 'UNDER_REVIEW':
      return 'Este pagamento está em Disputa: o valor está retido, e o estorno volta a valer se a Disputa for ganha.';
    case 'LOST':
      return 'A Disputa deste pagamento foi perdida: o valor já saiu do saldo, e não há o que estornar.';
    default:
      return null;
  }
}
