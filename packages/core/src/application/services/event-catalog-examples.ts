import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { PaymentMethod } from '../../domain/entities/payment.entity';
import { CardBrand } from '../../domain/enums/card-brand.enum';
import { PixChargeObject, PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { WithdrawalObject, WithdrawalStatus } from '../../domain/entities/withdrawal.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { PublicEventType } from '../../domain/constants/event-catalog';
import { PaymentAttemptView } from '../../domain/read-models/payment-attempt';
import { PaymentLinkEventData } from './payment-link-event.service';
import { DisputeView } from './dispute-view';
import { FeePolicy } from './fee-policy.service';
import {
  CommercialTermsMethod,
  DEFAULT_COMMERCIAL_TERMS,
} from '../../domain/value-objects/commercial-terms.vo';
import { expectedReleaseDate } from '../../domain/policies/release-date.policy';

/**
 * Exemplos de `data` por tipo de evento, usados para gerar `docs/EVENTS.md`.
 *
 * Sao literais **tipados**, de proposito: se `PaymentObject`,
 * `PaymentLinkEventData` ou `WithdrawalObject` ganharem, perderem ou
 * renomearem um campo, o build quebra aqui e o exemplo tem que ser corrigido
 * junto. Um exemplo escrito a mao em Markdown apodreceria em silencio, que e
 * exatamente o problema que este catalogo existe para resolver.
 *
 * Ids e datas sao fixos para o doc gerado ser estavel entre execucoes. Taxa e
 * prazo nao: saem da tabela de uma loja nova, com as contas do produto.
 */

const EXAMPLE_STORE_ID = 'sto_2f8a91c4';
const EXAMPLE_CHARGE_ID = 'pch_4b1d77e0';
const EXAMPLE_PAYMENT_ID = 'pay_9c3e51ab';
const EXAMPLE_LINK_ID = 'lnk_7d20f6c1';
const EXAMPLE_WITHDRAWAL_ID = 'wdl_1a5c8e93';

const createdAt = new Date('2026-05-15T12:00:00.000Z');
const expiresAt = new Date('2026-05-15T12:30:00.000Z');
const paidAt = new Date('2026-05-15T12:04:12.000Z');
const expectedReleaseAt = expectedReleaseDate(
  paidAt,
  DEFAULT_COMMERCIAL_TERMS[PaymentMethod.PIX].releaseDays,
);

/** O valor cobrado e o que a loja nova paga por ele, no metodo. */
function charged(amount: number, paymentMethod: CommercialTermsMethod) {
  const { feeInCents, netAmountInCents } = new FeePolicy().calculate({
    amountInCents: amount,
    paymentMethod,
    terms: DEFAULT_COMMERCIAL_TERMS[paymentMethod],
  });
  return { amount, fee: feeInCents, netAmount: netAmountInCents, paymentMethod };
}

const pixCharge: PixChargeObject = {
  id: EXAMPLE_CHARGE_ID,
  storeId: EXAMPLE_STORE_ID,
  amount: 12990,
  currency: 'BRL',
  status: PixChargeStatus.OPEN,
  pixQrCode: 'data:image/png;base64,<qr omitido no exemplo>',
  pixCopyPaste: '00020126580014BR.GOV.BCB.PIX...',
  pixTxId: 'HPL9c3e51ab',
  expiresAt,
  createdAt,
  updatedAt: createdAt,
};

const basePayment: PaymentAttemptView = {
  id: EXAMPLE_PAYMENT_ID,
  storeId: EXAMPLE_STORE_ID,
  customerId: 'cus_6e40b2df',
  pixChargeId: EXAMPLE_CHARGE_ID,
  ...charged(12990, PaymentMethod.PIX),
  currency: 'BRL',
  description: 'Camiseta Hockpay P',
  payerName: 'Ana Ribeiro',
  payerDocument: '529.982.247-25',
  payerEmail: 'ana@example.com',
  status: PaymentStatus.PENDING,
  environment: Environment.TEST,
  totalRefunded: 0,
  pixCharge,
  expiresAt,
  // Sem Disputa: o resumo vem nulo. Com Disputa, `{ id, status, reason, amount }`.
  dispute: null,
  createdAt,
  updatedAt: createdAt,
  attemptNumber: 1,
  attemptCount: 1,
  isLatestAttempt: true,
};

const confirmedPayment: PaymentAttemptView = {
  ...basePayment,
  status: PaymentStatus.CONFIRMED,
  paidAt,
  expectedReleaseAt,
  updatedAt: paidAt,
  pixCharge: { ...pixCharge, status: PixChargeStatus.PAID, updatedAt: paidAt },
};

/**
 * Um cartao recusado: nasce FAILED, sem cobranca Pix e sem expiracao. Do
 * cartao so vem a Bandeira, o final e a validade.
 */
const declinedCardPayment: PaymentAttemptView = {
  id: 'pay_5a7c02de',
  storeId: EXAMPLE_STORE_ID,
  customerId: 'cus_6e40b2df',
  ...charged(12990, PaymentMethod.CREDIT_CARD),
  currency: 'BRL',
  description: 'Camiseta Hockpay P',
  payerName: 'Ana Ribeiro',
  payerDocument: '529.982.247-25',
  payerEmail: 'ana@example.com',
  status: PaymentStatus.FAILED,
  environment: Environment.TEST,
  card: { brand: CardBrand.VISA, last4: '9995', expMonth: 12, expYear: 2030 },
  totalRefunded: 0,
  failedReason: 'insufficient_funds',
  failedAt: createdAt,
  dispute: null,
  createdAt,
  updatedAt: createdAt,
};

const linkData: PaymentLinkEventData = {
  id: EXAMPLE_LINK_ID,
  status: 'ACTIVE',
  amount: 12990,
  currency: 'BRL',
  environment: Environment.TEST,
  title: 'Camiseta Hockpay',
  description: 'Tamanho P, entrega em 5 dias uteis',
  internal_reference: 'pedido-4471',
  checkout_url: 'https://checkout.hockpay.dev/pay/9f2c1ba0e7d4',
  pix_charge_id: EXAMPLE_CHARGE_ID,
  items: [
    {
      id: 'pli_0b73d914',
      productId: 'prd_51ce8a20',
      productExternalId: 'camiseta-p',
      name: 'Camiseta Hockpay',
      description: 'Tamanho P',
      quantity: 1,
      unitPrice: 12990,
      totalPrice: 12990,
      imageUrl: 'https://cdn.example.com/camiseta-p.png',
      createdAt,
      updatedAt: createdAt,
    },
  ],
  payment_id: null,
  failed_payment_count: 0,
  expires_at: expiresAt,
  opened_at: null,
  cancelled_at: null,
  created_at: createdAt,
  updated_at: createdAt,
};

const withdrawal: WithdrawalObject = {
  id: EXAMPLE_WITHDRAWAL_ID,
  accountId: 'acc_3d91f7b2',
  bankAccountId: 'bnk_88a2c105',
  amount: 50000,
  // WithdrawalPolicy.defaults.feeInCents.
  fee: 199,
  netAmount: 49801,
  environment: Environment.TEST,
  status: WithdrawalStatus.PENDING,
  processingAttempts: 0,
  createdAt,
  updatedAt: createdAt,
};

const disputeOpenedAt = new Date('2026-05-20T09:00:00.000Z');

/**
 * Uma Disputa de um cartao de 12.990 com 2.990 ja estornados: o valor
 * disputado e o bruto que falta, 10.000, e a Tarifa de Disputa e 1.500.
 */
const openDispute: DisputeView = {
  id: 'dsp_8e21c0f4',
  storeId: EXAMPLE_STORE_ID,
  environment: Environment.TEST,
  paymentId: 'pay_3f6d90b2',
  status: 'OPEN',
  reason: 'fraudulent',
  amount: 10000,
  fee: 1500,
  currency: 'BRL',
  respondBy: new Date('2026-05-27T09:00:00.000Z'),
  evidence: null,
  decision: null,
  openedAt: disputeOpenedAt,
  closedAt: null,
  updatedAt: disputeOpenedAt,
  payment: {
    id: 'pay_3f6d90b2',
    status: PaymentStatus.CONFIRMED,
    amount: 12990,
    totalRefunded: 2990,
    currency: 'BRL',
    paymentMethod: PaymentMethod.CREDIT_CARD,
    card: { brand: CardBrand.VISA, last4: '4242', expMonth: 12, expYear: 2030 },
    externalId: 'pedido-4471',
    description: 'Camiseta Hockpay P',
    paidAt,
  },
};

const evidenceSubmittedAt = new Date('2026-05-21T14:30:00.000Z');
const underReviewDispute: DisputeView = {
  ...openDispute,
  status: 'UNDER_REVIEW',
  evidence: {
    text: 'Pedido entregue no endereco do comprador, com assinatura.',
    trackingCode: 'BR123456789',
    deliveredAt: new Date('2026-05-17T16:00:00.000Z'),
    orderUrl: 'https://loja.example.com/pedidos/4471',
    submittedAt: evidenceSubmittedAt,
  },
  updatedAt: evidenceSubmittedAt,
};

const decidedAt = new Date('2026-05-22T10:00:00.000Z');
function closedDispute(status: 'WON' | 'LOST'): DisputeView {
  return {
    ...underReviewDispute,
    status,
    decision: { by: 'SIMULATION', operatorId: null, reason: null, decidedAt },
    closedAt: decidedAt,
    updatedAt: decidedAt,
  };
}

/** `sanitizeWithdrawal` acrescenta o storeId ao objeto do saque. */
function withdrawalData(overrides: Partial<WithdrawalObject>): Record<string, unknown> {
  return { ...withdrawal, ...overrides, storeId: EXAMPLE_STORE_ID };
}

/**
 * `OutboxEvent.create` injeta `storeId` no payload de todo evento, entao os
 * exemplos precisam mostra-lo tambem.
 */
function withStoreId(data: object): Record<string, unknown> {
  return { ...data, storeId: EXAMPLE_STORE_ID };
}

export const EVENT_EXAMPLES: Record<PublicEventType, Record<string, unknown>> = {
  'payment.created': withStoreId(basePayment),
  'payment.confirmed': withStoreId(confirmedPayment),
  'payment.failed': withStoreId(declinedCardPayment),
  'payment.expired': withStoreId({
    ...basePayment,
    status: PaymentStatus.EXPIRED,
    pixCharge: { ...pixCharge, status: PixChargeStatus.EXPIRED },
  }),
  'payment.released': withStoreId({
    ...confirmedPayment,
    status: PaymentStatus.RELEASED,
    releasedAt: new Date(expectedReleaseAt.getTime() + 7_000),
  }),
  'payment.refunded': withStoreId({
    ...confirmedPayment,
    status: PaymentStatus.REFUNDED,
    totalRefunded: 12990,
  }),

  'payment_link.created': withStoreId(linkData),
  'payment_link.paid': withStoreId({
    ...linkData,
    status: 'PAID',
    payment_id: EXAMPLE_PAYMENT_ID,
    opened_at: new Date('2026-05-15T12:02:00.000Z'),
  }),
  'payment_link.expired': withStoreId({ ...linkData, status: 'EXPIRED' }),
  'payment_link.cancelled': withStoreId({
    ...linkData,
    status: 'CANCELLED',
    cancelled_at: new Date('2026-05-15T12:10:00.000Z'),
  }),

  'withdrawal.created': withdrawalData({}),
  // markProcessing conta a tentativa antes do payout.
  'withdrawal.processing': withdrawalData({
    status: WithdrawalStatus.PROCESSING,
    processingAttempts: 1,
  }),
  'withdrawal.completed': withdrawalData({
    status: WithdrawalStatus.COMPLETED,
    processingAttempts: 1,
    paidAt: new Date('2026-05-15T12:20:00.000Z'),
    pixE2eId: 'E1234567820260515122000abcdef123',
  }),
  // O worker falha o saque na terceira tentativa, e o motivo e a mensagem do
  // erro do payout: no simulador, a falha forcada.
  'withdrawal.failed': withdrawalData({
    status: WithdrawalStatus.FAILED,
    processingAttempts: 3,
    failedReason: 'Simulated withdrawal processor failure',
  }),

  'dispute.opened': withStoreId(openDispute),
  'dispute.evidence_submitted': withStoreId(underReviewDispute),
  'dispute.won': withStoreId(closedDispute('WON')),
  'dispute.lost': withStoreId(closedDispute('LOST')),

  'webhook.test': {
    test: true,
    timestamp: 1778846400,
    message: 'This is a test webhook from Hockpay',
    configId: 'whc_2c9e4470',
  },
  'alert.test': {
    test: true,
    message: 'Teste de alerta Hockpay',
    alertConfigId: 'alc_5f13ba82',
    createdAt: createdAt.toISOString(),
  },
};
