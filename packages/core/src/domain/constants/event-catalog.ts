/**
 * Catalogo canonico de eventos publicos.
 *
 * Esta e a unica fonte de verdade sobre quais eventos existem, em que versao
 * o envelope de cada um esta congelado e o que cada um significa. Derivam
 * daqui, e nao de listas paralelas:
 *
 * - `ALLOWED_WEBHOOK_EVENTS` / `ALLOWED_ALERT_EVENTS` (a que o lojista assina)
 * - a `version` gravada em cada `OutboxEvent` na producao do evento
 * - `docs/EVENTS.md`, gerado por `pnpm docs:events`
 *
 * O efeito pratico e que um tipo novo nao consegue chegar em producao sem
 * versao e sem catalogo: se nao esta aqui, `assertKnownEventType` derruba a
 * emissao no teste, e o doc drift test derruba a CI.
 */

import { InternalInvariantError } from '../errors/internal-invariant.error';

/**
 * `subscribable`: evento de dominio. Nasce no outbox, e entregue pelo worker e
 * chega no endpoint dentro do envelope versionado.
 *
 * `manual`: disparo de teste. Nao passa pelo outbox, so acontece quando o
 * lojista pede, e hoje **nao** usa o envelope — vai um corpo proprio, mais
 * simples. Esta catalogado porque chega na mesma URL e portanto e contrato.
 */
export type EventDelivery = 'subscribable' | 'manual';

export interface EventDefinition {
  /**
   * Versao do envelope deste tipo. Sobe quando a forma de `data` muda de um
   * jeito que quebra quem ja consome. Campo novo e opcional nao sobe versao.
   */
  readonly version: number;
  /** Agregado de origem, o mesmo gravado em `OutboxEvent.aggregateType`. */
  readonly aggregateType: string;
  /** Uma linha, na voz do integrador: o que aconteceu no mundo. */
  readonly summary: string;
  /** Em que ponto exato do fluxo o evento e produzido. */
  readonly emittedWhen: string;
  readonly delivery: EventDelivery;
}

export const EVENT_CATALOG = {
  'payment.created': {
    version: 1,
    aggregateType: 'Payment',
    summary: 'Uma cobrança Pix foi criada e o QR code já pode ser apresentado ao pagador.',
    emittedWhen:
      'Na criação do pagamento Pix, seja por API, checkout session ou Payment Link. O cartão ' +
      'não emite: ele nasce decidido e sai direto `payment.confirmed` ou `payment.failed`.',
    delivery: 'subscribable',
  },
  'payment.confirmed': {
    version: 1,
    aggregateType: 'Payment',
    summary: 'O pagamento foi confirmado e o valor líquido entrou no saldo pendente da loja.',
    emittedWhen:
      'Na liquidação da cobrança, junto da emissão do recibo e do lançamento no ledger. No ' +
      'cartão, na própria criação, quando o Cartão de teste aprova.',
    delivery: 'subscribable',
  },
  'payment.failed': {
    version: 1,
    aggregateType: 'Payment',
    summary:
      'Uma tentativa de pagamento falhou: um Pix marcado como falho, ou um cartão recusado com o motivo em `failedReason`.',
    emittedWhen:
      'Quando a tentativa Pix é marcada como falha (simulação ou recusa), ou na própria criação ' +
      'do cartão, quando o Cartão de teste recusa. Cada Recusa traz `failedReason` com o motivo ' +
      '(`insufficient_funds`, `stolen_card`, `incorrect_cvc`, `expired_card`, `generic_decline`) ' +
      'e `failedAt`.',
    delivery: 'subscribable',
  },
  'payment.expired': {
    version: 1,
    aggregateType: 'Payment',
    summary: 'A cobrança expirou sem pagamento e não aceita mais tentativas.',
    emittedWhen:
      'Pelo job de expiração no worker, pelo endpoint TEST de simulação, ou pela primeira ' +
      'operação que encontra o pagamento PENDING já vencido: a confirmação, ' +
      '`GET /payments/:id` e `GET /customer-history/customers/:customerExternalId/payments/:paymentId`. ' +
      'Todos expiram pelo mesmo caminho, na mesma transação que trava o pagamento, então o ' +
      'evento sai uma vez só, com o mesmo payload, seja qual for o caminho.',
    delivery: 'subscribable',
  },
  'payment.released': {
    version: 1,
    aggregateType: 'Payment',
    summary: 'O valor saiu do saldo pendente e virou saldo disponível para saque.',
    emittedWhen: 'Na liberação do repasse, após o período de retenção.',
    delivery: 'subscribable',
  },
  'payment.refunded': {
    version: 1,
    aggregateType: 'Payment',
    summary: 'O pagamento foi estornado, total ou parcialmente.',
    emittedWhen: 'Na conclusão do estorno, com o lançamento de débito já no ledger.',
    delivery: 'subscribable',
  },

  'payment_link.created': {
    version: 1,
    aggregateType: 'PaymentLink',
    summary: 'Um Payment Link foi criado e já pode ser compartilhado.',
    emittedWhen:
      'Na criação do link, por API ou pelo dashboard — útil para quem cria links fora do próprio backend.',
    delivery: 'subscribable',
  },
  'payment_link.paid': {
    version: 1,
    aggregateType: 'PaymentLink',
    summary: 'Um Payment Link foi pago e está fechado.',
    emittedWhen:
      'Na liquidação da tentativa que confirmou o link, logo após o `payment.confirmed` correspondente.',
    delivery: 'subscribable',
  },
  'payment_link.expired': {
    version: 1,
    aggregateType: 'PaymentLink',
    summary: 'Um Payment Link expirou sem ser pago.',
    emittedWhen:
      'Quando a cobrança por trás do link expira: pelo job de expiração, por simulação TEST ' +
      '(expirar ou confirmar uma tentativa vencida), pela leitura de uma tentativa vencida ' +
      '(as mesmas de `payment.expired`) ou quando o pagar/falhar público do link ' +
      'encontra a cobrança vencida -- neste último caso mesmo sem nenhuma tentativa. ' +
      'Atenção: o job varre `Payment`, não `PaymentLink` -- um link que venceu sem nenhuma ' +
      'tentativa e sem ninguém chamar pagar/falhar depois aparece como EXPIRED na leitura, mas ' +
      'não produz este evento. Enquanto o status do link for derivado e não houver varredura ' +
      'por link, conte com a leitura para esse caso.',
    delivery: 'subscribable',
  },
  'payment_link.cancelled': {
    version: 1,
    aggregateType: 'PaymentLink',
    summary: 'Um Payment Link foi cancelado pelo lojista antes de ser pago.',
    emittedWhen:
      'No cancelamento do link, que também cancela a cobrança aberta. Sai uma vez por link: ' +
      'cancelar de novo, ou cancelar um link cuja cobrança já expirou, é no-op e não emite.',
    delivery: 'subscribable',
  },

  'withdrawal.created': {
    version: 1,
    aggregateType: 'Withdrawal',
    summary: 'Um saque foi solicitado e o valor ficou reservado no saldo da loja.',
    emittedWhen: 'Na criação do saque, com a reserva de saldo já aplicada.',
    delivery: 'subscribable',
  },
  'withdrawal.processing': {
    version: 1,
    aggregateType: 'Withdrawal',
    summary: 'O saque entrou em processamento.',
    emittedWhen: 'Quando o worker assume o saque para processar.',
    delivery: 'subscribable',
  },
  'withdrawal.completed': {
    version: 1,
    aggregateType: 'Withdrawal',
    summary: 'O saque foi concluído e o valor saiu do saldo da loja.',
    emittedWhen: 'Na conclusão do saque simulado, com o débito lançado no ledger.',
    delivery: 'subscribable',
  },
  'withdrawal.failed': {
    version: 1,
    aggregateType: 'Withdrawal',
    summary: 'O saque falhou e o valor reservado voltou para o saldo disponível.',
    emittedWhen: 'Na falha do processamento, após a devolução da reserva.',
    delivery: 'subscribable',
  },

  'dispute.opened': {
    version: 1,
    aggregateType: 'Dispute',
    summary:
      'O emissor contestou um pagamento de cartão: o valor não estornado ficou bloqueado e a Tarifa de Disputa foi cobrada.',
    emittedWhen:
      'Na abertura da Disputa, com o valor já movido do disponível para o bloqueado e a tarifa ' +
      'já debitada do disponível, que pode ficar negativo. Duas origens: em TEST, ' +
      '`POST /payments/:id/simulate/dispute`; em TEST e LIVE, o DisputeJob do worker, cerca de 2 ' +
      'minutos depois de um pagamento aprovado com o Cartão de teste `4000000000000259`, com ' +
      'motivo `fraudulent`. O `respondBy` diz até quando a loja responde.',
    delivery: 'subscribable',
  },
  'dispute.evidence_submitted': {
    version: 1,
    aggregateType: 'Dispute',
    summary: 'A loja respondeu à Disputa com a Evidência, e a decisão agora é de outro.',
    emittedWhen:
      'Quando a Evidência é enviada por `POST /disputes/:id/evidence` ou pelo dashboard, com a ' +
      'Disputa já em `UNDER_REVIEW`. Sai uma vez por Disputa: a loja responde uma vez só.',
    delivery: 'subscribable',
  },
  'dispute.won': {
    version: 1,
    aggregateType: 'Dispute',
    summary: 'A loja ganhou a Disputa: o valor bloqueado voltou ao disponível. A tarifa não volta.',
    emittedWhen:
      'No desfecho da Disputa como ganha, com o lançamento `DISPUTE_WON` já no ledger: pela mesa, ' +
      'que decide uma Disputa `UNDER_REVIEW` com motivo (`decision.by` `OPERATOR`), ou, em TEST, ' +
      'por `POST /disputes/:id/simulate/win` (`SIMULATION`). Depois dele o pagamento volta a ' +
      'aceitar estorno.',
    delivery: 'subscribable',
  },
  'dispute.lost': {
    version: 1,
    aggregateType: 'Dispute',
    summary:
      'A loja perdeu a Disputa: o valor bloqueado saiu de vez. Nem a tarifa nem a taxa do pagamento voltam.',
    emittedWhen:
      'No desfecho da Disputa como perdida, com o lançamento `DISPUTE_LOST` já no ledger. Três ' +
      'origens: o prazo, quando o DisputeJob encontra uma Disputa `OPEN` com o `respondBy` vencido ' +
      '(em TEST e LIVE, `decision.by` `SYSTEM`, com o motivo "Prazo de resposta vencido sem ' +
      'Evidencia"); a mesa, que decide uma `UNDER_REVIEW` com motivo (`OPERATOR`); e, em TEST, ' +
      '`POST /disputes/:id/simulate/lose` (`SIMULATION`). Depois dele o pagamento não aceita ' +
      'estorno.',
    delivery: 'subscribable',
  },

  'webhook.test': {
    version: 1,
    aggregateType: 'WebhookConfig',
    summary: 'Disparo de teste para o lojista validar assinatura e endpoint.',
    emittedWhen:
      'Somente quando o lojista pede um teste no dashboard ou pela API. Não passa pelo outbox e não carrega o envelope.',
    delivery: 'manual',
  },
  'alert.test': {
    version: 1,
    aggregateType: 'AlertConfig',
    summary: 'Disparo de teste para o lojista validar um canal de alerta.',
    emittedWhen:
      'Somente quando o lojista pede um teste de alerta. Vai pelo canal do alerta (Discord), não por webhook.',
    delivery: 'manual',
  },
} as const satisfies Record<string, EventDefinition>;

/** Todo tipo de evento que o sistema sabe produzir, assinavel ou nao. */
export type PublicEventType = keyof typeof EVENT_CATALOG;

export const ALL_EVENT_TYPES = Object.keys(EVENT_CATALOG) as PublicEventType[];

export function isKnownEventType(eventType: string): eventType is PublicEventType {
  return Object.prototype.hasOwnProperty.call(EVENT_CATALOG, eventType);
}

export function getEventDefinition(eventType: PublicEventType): EventDefinition {
  return EVENT_CATALOG[eventType];
}

/**
 * Versao do envelope para um tipo. Tipos desconhecidos caem em 1 em vez de
 * explodir: um evento antigo, gravado antes de o catalogo existir, ainda
 * precisa poder ser reentregue a partir da DLQ.
 */
export function eventContractVersion(eventType: string): number {
  return isKnownEventType(eventType) ? EVENT_CATALOG[eventType].version : 1;
}

/**
 * Guarda para o caminho de producao: emitir um tipo fora do catalogo e bug de
 * programacao, nao entrada de usuario.
 */
export function assertKnownEventType(eventType: string): asserts eventType is PublicEventType {
  if (!isKnownEventType(eventType)) {
    throw new InternalInvariantError(
      `Unknown event type "${eventType}". Add it to EVENT_CATALOG before emitting it.`,
    );
  }
}
