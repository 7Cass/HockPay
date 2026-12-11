import {
  DISPUTE_STATUS_LABEL,
  type DisputeStatus,
  type PaymentDisputeSummary,
} from './api-contracts';
import type { Tone } from './tone';

/**
 * A Disputa como o lojista a lê (docs/adr/0015).
 *
 * A API guarda códigos (`OPEN`, `fraudulent`); quem traduz é quem mostra. O
 * nome do status e do motivo vem de `core/`, com as mesmas palavras da mesa
 * (`disputeReasonLabel` passa direto pela costura). O tom mora aqui, e não no
 * `tone.ts` geral, porque `OPEN` de uma Disputa é "Aberta" e pede resposta —
 * um `OPEN` genérico no mapa de todos os status mudaria a cor de qualquer
 * outra coisa aberta no console.
 */

export { disputeReasonLabel } from './api-contracts';

/** Aberta pede ação do lojista; em análise espera a decisão de outro. */
const STATUS_TONES: Readonly<Record<DisputeStatus, Tone>> = {
  OPEN: 'warn',
  UNDER_REVIEW: 'neutral',
  WON: 'ok',
  LOST: 'bad',
};

export const DISPUTE_STATUS_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Todos os status' },
  ...(Object.keys(DISPUTE_STATUS_LABEL) as DisputeStatus[]).map((value) => ({
    value,
    label: DISPUTE_STATUS_LABEL[value],
  })),
];

export function disputeStatusLabel(status: DisputeStatus): string {
  return DISPUTE_STATUS_LABEL[status] ?? status;
}

export function disputeStatusTone(status: DisputeStatus): Tone {
  return STATUS_TONES[status] ?? 'neutral';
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
  dispute: { status: DisputeStatus; respondBy: string },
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
  dispute: { status: DisputeStatus; respondBy: string },
  now: number = Date.now(),
): boolean {
  return dispute.status === 'OPEN' && new Date(dispute.respondBy).getTime() > now;
}

/** O prazo aperta quando falta menos de um dia. */
export function deadlineTone(
  dispute: { status: DisputeStatus; respondBy: string },
  now: number = Date.now(),
): Tone | null {
  if (dispute.status !== 'OPEN') return null;
  return new Date(dispute.respondBy).getTime() - now < DAY ? 'bad' : 'warn';
}

/**
 * Simular o desfecho é coisa de TEST, e só de uma Disputa ainda em aberto:
 * a API responde 409 a uma fechada e recusa a simulação em LIVE.
 */
export function canSimulateDispute(status: DisputeStatus, isLive: boolean): boolean {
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
