import { type CardBrand, type PaymentMethod, cardLabel, paymentMethodLabel } from './api-contracts';
import type { Tone } from './tone';

/**
 * Os desfechos que o lojista pode forçar numa cobrança, e quando.
 *
 * A promessa da landing é "escolha o final": confirmar, falhar, expirar. O
 * dashboard antigo nunca entregou isso — `POST /dev/simulate/:id/*` existe na
 * API desde sempre e não tem **uma** chamada no front. Este arquivo é a regra
 * de quando cada ação faz sentido, e é regra pura: a tela pergunta, e a API
 * continua sendo quem decide.
 *
 * A ordem importa. `PENDING` oferece os três finais de uma cobrança viva;
 * `CONFIRMED` oferece só a liberação, que o worker faria sozinho na data
 * prevista. Estado morto não oferece nada — e a tela some com o painel em vez
 * de mostrar botão desligado, porque botão desligado convida ao clique.
 */
export type OutcomeAction = 'confirm' | 'fail' | 'expire' | 'release';

export interface Outcome {
  readonly action: OutcomeAction;
  readonly label: string;
  /** O que acontece, em uma frase, para o segundo passo da confirmação. */
  readonly effect: string;
  readonly tone: Tone;
}

const OUTCOMES: Readonly<Record<OutcomeAction, Outcome>> = {
  confirm: {
    action: 'confirm',
    label: 'Confirmar',
    effect:
      'O pagamento passa a confirmado, o comprovante é emitido e o líquido entra no saldo a receber.',
    tone: 'ok',
  },
  release: {
    action: 'release',
    label: 'Liberar',
    effect:
      'O líquido sai do saldo a receber e entra no disponível agora, sem esperar a data prevista.',
    tone: 'ok',
  },
  fail: {
    action: 'fail',
    label: 'Falhar',
    effect: 'A cobrança passa a falha, com o motivo registrado. Nenhum lançamento é criado.',
    tone: 'bad',
  },
  expire: {
    action: 'expire',
    label: 'Expirar',
    effect: 'A cobrança vence sem confirmação, como se o prazo do Pix tivesse passado.',
    tone: 'warn',
  },
};

/**
 * O que dá para forçar num pagamento com este status. Vazio = nada a fazer.
 *
 * O cartão nasce decidido: a autorização já disse aprovado ou recusado, e a
 * API responde 409 a confirmar, falhar ou expirar um cartão. Dele só sobra a
 * liberação, que não depende da autorização e vale para qualquer método.
 */
export function outcomesFor(status: string, paymentMethod?: PaymentMethod): readonly Outcome[] {
  if (isCard(paymentMethod)) {
    return status?.toUpperCase() === 'CONFIRMED' ? [OUTCOMES.release] : [];
  }

  switch (status?.toUpperCase()) {
    case 'PENDING':
      return [OUTCOMES.confirm, OUTCOMES.fail, OUTCOMES.expire];
    case 'CONFIRMED':
      return [OUTCOMES.release];
    default:
      return [];
  }
}

/* ── Método e cartão ──────────────────────────────────────────────────────── */

export function isCard(paymentMethod?: PaymentMethod | null): boolean {
  return paymentMethod === 'CREDIT_CARD';
}

/** O que a coluna de método mostra: o método e, no cartão, a Bandeira e o final. */
export interface PaymentMethodCell {
  readonly method: string;
  readonly card: string | null;
}

/**
 * Serve ao pagamento e ao comprovante, que copia do pagamento o método, a
 * Bandeira e o final (a validade fica só no pagamento).
 */
export function paymentMethodCell(source: {
  readonly paymentMethod?: PaymentMethod | null;
  readonly card?: { readonly brand: CardBrand; readonly last4: string } | null;
}): PaymentMethodCell {
  return {
    method: paymentMethodLabel(source.paymentMethod),
    card: source.card ? cardLabel(source.card) : null,
  };
}

/** O final do cartão. O Hockpay não tem o resto para mostrar. */
export function cardTailLabel(card: { readonly last4: string }): string {
  return `•••• ${card.last4}`;
}

/** A validade como está impressa no cartão: MM/AA. */
export function cardExpiryLabel(card: {
  readonly expMonth: number;
  readonly expYear: number;
}): string {
  return `${String(card.expMonth).padStart(2, '0')}/${String(card.expYear).slice(-2)}`;
}

/**
 * Os motivos de Recusa, um rótulo por código.
 *
 * É o único mapa deles no console, e o checkout (`apps/checkout/src/lib/cards.ts`)
 * mostra as mesmas frases ao comprador. O código é o `failedReason` que a API grava
 * num cartão recusado e que o webhook leva; o lojista lê a frase, e o código
 * fica ao lado para ele achar o mesmo caso na integração.
 */
const DECLINE_LABELS: Readonly<Record<string, string>> = {
  insufficient_funds: 'Saldo insuficiente',
  stolen_card: 'Cartão bloqueado (roubo ou perda)',
  incorrect_cvc: 'CVV incorreto',
  expired_card: 'Cartão vencido',
  generic_decline: 'Recusado pelo emissor',
};

/** A frase da Recusa, ou `null` quando o motivo não é um código de Recusa. */
export function declineLabel(reason?: string | null): string | null {
  if (!reason) return null;
  return DECLINE_LABELS[reason] ?? null;
}

/** O motivo padrão de uma falha forçada, quando o lojista não escreve um. */
export const DEFAULT_FAIL_REASON = 'Falha simulada pelo console';

/**
 * O tom de um link de pagamento.
 *
 * `ACTIVE` sai do vocabulário geral de propósito: um produto ativo está de pé,
 * mas um link ativo é só uma cobrança à espera de alguém — não é vitória
 * nenhuma até virar `PAID`.
 */
const LINK_TONES: Readonly<Record<string, Tone>> = {
  ACTIVE: 'neutral',
  OPENED: 'warn',
  PAID: 'ok',
  EXPIRED: 'bad',
  CANCELLED: 'bad',
};

export function linkTone(status: string): Tone | undefined {
  return LINK_TONES[status?.toUpperCase() ?? ''];
}

/** Estados em que a cobrança já morreu — nada mais entra por ela. */
const TERMINAL_LINK = ['PAID', 'EXPIRED', 'CANCELLED'];

export function isLinkTerminal(status: string): boolean {
  return TERMINAL_LINK.includes(status?.toUpperCase() ?? '');
}

/**
 * Simular pela tentativa do link exige duas coisas: o link vivo e a PixCharge
 * aberta. A segunda é o que o dashboard antigo já checava, e some do olho de
 * quem lê só o status do link.
 */
export function canSimulateLink(status: string, chargeStatus: string): boolean {
  return !isLinkTerminal(status) && chargeStatus?.toUpperCase() === 'OPEN';
}

/** Por que a simulação do link está indisponível — a tela diz, em vez de sumir. */
export function linkSimulationBlocker(status: string, chargeStatus: string): string | null {
  if (isLinkTerminal(status)) return 'Link pago, expirado ou cancelado não aceita nova tentativa.';
  if (chargeStatus?.toUpperCase() !== 'OPEN') return 'A cobrança Pix deste link não está aberta.';
  return null;
}

/** Quanto ainda dá para estornar de um pagamento. */
export function refundableAmount(amount: number, totalRefunded = 0): number {
  return Math.max(amount - totalRefunded, 0);
}

/**
 * O que impede este estorno, ou `null` quando nada impede.
 *
 * Estorno parcial **não** muda o status do pagamento — ele segue `CONFIRMED`
 * ou `RELEASED` até o estornado cobrir o total. Por isso a pergunta é sobre o
 * estornável restante, e não sobre o status.
 */
export function refundBlocker(input: {
  status: string;
  amount: number;
  totalRefunded?: number;
  requested: number;
}): string | null {
  const status = input.status?.toUpperCase();
  const remaining = refundableAmount(input.amount, input.totalRefunded);

  if (status !== 'CONFIRMED' && status !== 'RELEASED') {
    return 'Só cobrança confirmada ou liberada pode ser estornada.';
  }
  if (remaining <= 0) return 'Esta cobrança já foi estornada por inteiro.';
  if (input.requested < 1) return 'Informe um valor maior que zero.';
  if (input.requested > remaining) return 'O valor passa do que ainda dá para estornar.';

  return null;
}
