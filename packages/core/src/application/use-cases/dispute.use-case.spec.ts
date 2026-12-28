import { describe, expect, it, vi } from 'vitest';
import { CreatePaymentUseCase, ICreatePaymentInput } from './create-payment.use-case';
import { CreateRefundUseCase } from './create-refund.use-case';
import { OpenDisputeUseCase } from './open-dispute.use-case';
import { SubmitDisputeEvidenceUseCase } from './submit-dispute-evidence.use-case';
import { SimulateDisputeOutcomeUseCase } from './simulate-dispute-outcome.use-case';
import { ReleasePaymentUseCase } from './release-payment.use-case';
import { CreateWithdrawalUseCase } from './create-withdrawal.use-case';
import { GetDisputeUseCase } from './get-dispute.use-case';
import { ListDisputesUseCase } from './list-disputes.use-case';
import { BankAccount } from '../../domain/entities/bank-account.entity';
import { Account } from '../../domain/entities/account.entity';
import { Dispute } from '../../domain/entities/dispute.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { PixCharge } from '../../domain/entities/pix-charge.entity';
import { Receipt } from '../../domain/entities/receipt.entity';
import { Refund } from '../../domain/entities/refund.entity';
import { Store } from '../../domain/entities/store.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { FeePolicy } from '../services/fee-policy.service';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

/**
 * Disputa pela API, nos casos de uso, com o banco em memoria (spec #58,
 * ticket #59). O que se afirma e o que o integrador e o lojista veem: o
 * status e o valor da Disputa, o saldo, os lancamentos do extrato e os
 * eventos. Os numeros sao literais: a condicao da loja e 1,5% + 15 centavos,
 * entao um cartao de 10.000 deixa 165 de taxa e 9.835 de liquido, e a Tarifa
 * de Disputa e 1.500.
 */

type DisputeFilter = { storeId: string; environment: Environment; status?: string };

const FUTURE_YEAR = new Date().getUTCFullYear() + 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function makeHarness() {
  const store = Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Atelie Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus: StoreLiveStatus.APPROVED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 2 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
  const accounts = new Map<Environment, Account>([
    [Environment.TEST, Account.create({ storeId: store.id, environment: Environment.TEST })],
    [Environment.LIVE, Account.create({ storeId: store.id, environment: Environment.LIVE })],
  ]);
  const bankAccount = BankAccount.reconstitute({
    id: 'bank-1',
    storeId: store.id,
    pixKey: 'loja@example.com',
    pixKeyType: 'EMAIL',
    holderName: 'Atelie Corvo',
    holderDocument: '52998224725',
    isDefault: true,
    isVerified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  } as any);
  const payments = new Map<string, Payment>();
  const disputes = new Map<string, Dispute>();
  const refunds: Refund[] = [];
  // Mais recente primeiro, como o repositorio de verdade.
  const matching = (filter: DisputeFilter) =>
    [...disputes.values()]
      .filter(
        (dispute) =>
          dispute.storeId === filter.storeId &&
          dispute.environment === filter.environment &&
          (!filter.status || dispute.status === filter.status),
      )
      .reverse();
  const transactions: Transaction[] = [];
  const outbox: OutboxEvent[] = [];

  const repos = {
    paymentRepository: {
      externalIdExists: async () => false,
      save: async (payment: Payment) => void payments.set(payment.id, payment),
      saveItems: async () => {},
      update: async (payment: Payment) => void payments.set(payment.id, payment),
      findByIdAndStoreIdForUpdate: async (id: string, storeId: string) => {
        const payment = payments.get(id);
        return payment && payment.storeId === storeId ? payment : null;
      },
      findByIdForUpdate: async (id: string) => payments.get(id) ?? null,
      findByIdsAndStoreId: async (ids: string[], storeId: string) =>
        ids
          .map((id) => payments.get(id))
          .filter((payment): payment is Payment => payment?.storeId === storeId),
      findByPixChargeIdAndStoreId: async () => [],
    },
    pixChargeRepository: {
      save: async (_charge: PixCharge) => {},
      update: async () => {},
    },
    customerRepository: {
      findByExternalId: async () => null,
      findByDocument: async () => null,
      findById: async () => null,
      save: async () => {},
      update: async () => {},
    },
    storeRepository: { findById: async () => store },
    accountRepository: {
      findByStoreIdAndEnvironment: async (_s: string, env: Environment) =>
        accounts.get(env) ?? null,
      findByStoreIdAndEnvironmentForUpdate: async (_s: string, env: Environment) =>
        accounts.get(env) ?? null,
      update: async () => {},
    },
    transactionRepository: { save: async (t: Transaction) => void transactions.push(t) },
    receiptRepository: {
      incrementCounter: async () => 1,
      save: async (_receipt: Receipt) => {},
    },
    outboxWriter: { save: async (event: OutboxEvent) => void outbox.push(event) },
    refundRepository: {
      save: async (refund: Refund) => void refunds.push(refund),
      findByPaymentId: async (paymentId: string) =>
        refunds.filter((refund) => refund.paymentId === paymentId),
    },
    disputeRepository: {
      create: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
      update: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
      findById: async (id: string) => disputes.get(id) ?? null,
      findByIdForUpdate: async (id: string) => disputes.get(id) ?? null,
      findByPaymentId: async (paymentId: string) =>
        [...disputes.values()].find((dispute) => dispute.paymentId === paymentId) ?? null,
      list: async (filter: DisputeFilter & { limit: number; offset: number }) =>
        matching(filter).slice(filter.offset, filter.offset + filter.limit),
      count: async (filter: DisputeFilter) => matching(filter).length,
      summarizeHeld: async (scope: DisputeFilter) => {
        const held = matching(scope).filter(
          (dispute) => dispute.status === 'OPEN' || dispute.status === 'UNDER_REVIEW',
        );
        return {
          heldCount: held.length,
          heldAmount: held.reduce((sum, dispute) => sum + dispute.amount, 0),
        };
      },
    },
    paymentLinkRepository: {},
    bankAccountRepository: { findById: async () => bankAccount },
    withdrawalRepository: {
      sumAmountCreatedInRange: async () => 0,
      countCreatedInRange: async () => 0,
      save: async () => {},
    },
  };

  const unitOfWork = { execute: async (work: any) => work(repos) } as any;
  const createPayment = new CreatePaymentUseCase(
    unitOfWork,
    { generate: vi.fn(async () => ({ qrCodeBase64: 'qr', copyPaste: 'cc', txId: 'tx' })) },
    { scheduleExpiration: vi.fn(), cancelExpiration: vi.fn() },
    new FeePolicy(),
    'pix@hockpay.dev',
  );
  const createRefund = new CreateRefundUseCase(unitOfWork);
  const openDispute = new OpenDisputeUseCase(unitOfWork);
  const submitEvidence = new SubmitDisputeEvidenceUseCase(unitOfWork);
  const simulateOutcome = new SimulateDisputeOutcomeUseCase(unitOfWork);
  const releasePayment = new ReleasePaymentUseCase(unitOfWork);
  const createWithdrawal = new CreateWithdrawalUseCase(unitOfWork);
  const getDispute = new GetDisputeUseCase(unitOfWork);
  const listDisputes = new ListDisputesUseCase(unitOfWork);

  async function card(overrides: Partial<ICreatePaymentInput> = {}): Promise<Payment> {
    const { payment } = await createPayment.execute({
      storeId: store.id,
      amount: 10000,
      description: 'Camiseta',
      customer: { name: 'Ana Ribeiro', email: 'ana@example.com' },
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: {
        number: '4242424242424242',
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: '123',
        holderName: 'ANA RIBEIRO',
      },
      ...overrides,
    });
    return payments.get(payment.id)!;
  }

  function refund(paymentId: string, amount: number, environment = Environment.TEST) {
    return createRefund.execute({
      storeId: store.id,
      paymentId,
      amount,
      callerEnvironment: environment,
    });
  }

  function dispute(paymentId: string, extra: { reason?: string; env?: Environment } = {}) {
    return openDispute.execute({
      storeId: store.id,
      paymentId,
      reason: extra.reason,
      callerEnvironment: extra.env ?? Environment.TEST,
    });
  }

  function evidence(
    disputeId: string,
    input: { text: string; trackingCode?: string; deliveredAt?: Date; orderUrl?: string },
    scope: { storeId?: string; env?: Environment } = {},
  ) {
    return submitEvidence.execute({
      storeId: scope.storeId ?? store.id,
      environment: scope.env ?? Environment.TEST,
      disputeId,
      evidence: input,
    });
  }

  function simulate(disputeId: string, outcome: 'win' | 'lose', env = Environment.TEST) {
    return simulateOutcome.execute({
      storeId: store.id,
      environment: env,
      disputeId,
      outcome: outcome === 'win' ? 'WON' : 'LOST',
    });
  }

  function release(paymentId: string) {
    return releasePayment.execute({
      storeId: store.id,
      paymentId,
      callerEnvironment: Environment.TEST,
    });
  }

  function withdraw(amount: number) {
    return createWithdrawal.execute({
      storeId: store.id,
      bankAccountId: bankAccount.id,
      amount,
      environment: Environment.TEST,
    });
  }

  const balance = (env = Environment.TEST) => {
    const account = accounts.get(env)!;
    return { available: account.available, pending: account.pending, blocked: account.blocked };
  };
  const ledger = () =>
    transactions.map((t) => ({
      type: t.type,
      amount: t.amount,
      referenceType: t.referenceType,
    }));
  const events = () => outbox.map((event) => event.eventType);

  return {
    store,
    payments,
    disputes,
    outbox,
    card,
    refund,
    dispute,
    evidence,
    simulate,
    release,
    withdraw,
    getDispute,
    listDisputes,
    balance,
    ledger,
    events,
  };
}

describe('Disputa: abertura pela simulacao', () => {
  it('abre OPEN pelo bruto ainda nao estornado, motivo fraudulent, prazo de 7 dias, retem o valor e cobra a tarifa', async () => {
    const h = makeHarness();
    const payment = await h.card();
    await h.refund(payment.id, 2500);
    const before = h.balance();
    const openedAround = Date.now();

    const { dispute, payment: disputed } = await h.dispute(payment.id);

    expect(dispute.status).toBe('OPEN');
    expect(dispute.amount).toBe(7500);
    expect(dispute.fee).toBe(1500);
    expect(dispute.reason).toBe('fraudulent');
    expect(dispute.paymentId).toBe(payment.id);
    expect(dispute.environment).toBe(Environment.TEST);
    expect(dispute.evidence).toBeNull();
    expect(dispute.respondBy.getTime() - dispute.openedAt.getTime()).toBe(7 * DAY_MS);
    expect(Math.abs(dispute.openedAt.getTime() - openedAround)).toBeLessThan(5000);

    // O disponivel paga o valor e a tarifa, e fica negativo; o pendente nao muda.
    expect(h.balance()).toEqual({
      available: before.available - 7500 - 1500,
      pending: before.pending,
      blocked: 7500,
    });
    expect(h.ledger().slice(-2)).toEqual([
      { type: TransactionType.DISPUTE_OPENED, amount: 7500, referenceType: 'DISPUTE' },
      { type: TransactionType.FEE_CHARGED, amount: 1500, referenceType: 'DISPUTE' },
    ]);

    // O pagamento nao muda de status e ganha o resumo da Disputa.
    expect(disputed.status).toBe('CONFIRMED');
    expect(disputed.dispute).toEqual({
      id: dispute.id,
      status: 'OPEN',
      reason: 'fraudulent',
      amount: 7500,
    });

    expect(h.events().at(-1)).toBe('dispute.opened');
    expect(h.outbox.at(-1)?.payload).toMatchObject({
      id: dispute.id,
      status: 'OPEN',
      amount: 7500,
      payment: { id: payment.id, status: 'CONFIRMED', totalRefunded: 2500 },
    });
  });
});

describe('Disputa: quem pode ser disputado', () => {
  it('guarda o motivo pedido e recusa um motivo fora do conjunto', async () => {
    const h = makeHarness();
    const payment = await h.card();

    await expect(h.dispute(payment.id, { reason: 'chargeback' })).rejects.toMatchObject({
      code: 'INVALID_DISPUTE_REASON',
    });
    const { dispute } = await h.dispute(payment.id, { reason: 'product_not_received' });

    expect(dispute.reason).toBe('product_not_received');
    expect(dispute.amount).toBe(10000);
  });

  it('recusa Pix, cartao recusado, cartao estornado por inteiro e pagamento ja disputado, sem mexer no saldo', async () => {
    const h = makeHarness();
    const pix = await h.card({ paymentMethod: PaymentMethod.PIX, card: undefined });
    const declined = await h.card({
      card: {
        number: '4000000000000002',
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: '123',
        holderName: 'ANA RIBEIRO',
      },
    });
    const refunded = await h.card();
    await h.refund(refunded.id, 10000);
    const disputed = await h.card();
    await h.dispute(disputed.id);
    const before = h.balance();
    const eventsBefore = h.events().length;

    await expect(h.dispute(pix.id)).rejects.toMatchObject({ code: 'PAYMENT_NOT_DISPUTABLE' });
    await expect(h.dispute(declined.id)).rejects.toMatchObject({
      code: 'PAYMENT_NOT_DISPUTABLE',
    });
    await expect(h.dispute(refunded.id)).rejects.toMatchObject({
      code: 'PAYMENT_NOT_DISPUTABLE',
    });
    await expect(h.dispute(disputed.id)).rejects.toMatchObject({
      code: 'PAYMENT_ALREADY_DISPUTED',
    });

    expect(h.balance()).toEqual(before);
    expect(h.events()).toHaveLength(eventsBefore);
  });

  it('disputa um cartao ja liberado: retem do disponivel e o pagamento continua RELEASED', async () => {
    const h = makeHarness();
    const payment = await h.card();
    await h.release(payment.id);
    expect(h.balance()).toEqual({ available: 9835, pending: 0, blocked: 0 });

    const { dispute, payment: disputed } = await h.dispute(payment.id);

    expect(dispute.status).toBe('OPEN');
    expect(dispute.amount).toBe(10000);
    expect(h.balance()).toEqual({ available: -1665, pending: 0, blocked: 10000 });
    expect(disputed.status).toBe('RELEASED');
    expect(disputed.dispute).toMatchObject({ id: dispute.id, status: 'OPEN', amount: 10000 });
    expect(h.outbox.at(-1)?.payload).toMatchObject({
      id: dispute.id,
      payment: { id: payment.id, status: 'RELEASED' },
    });
  });

  it('recusa a simulacao em LIVE e a chave de um ambiente agindo no outro', async () => {
    const h = makeHarness();
    const live = await h.card({ environment: Environment.LIVE });
    const test = await h.card();

    await expect(h.dispute(live.id, { env: Environment.LIVE })).rejects.toMatchObject({
      code: 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    });
    await expect(h.dispute(live.id, { env: Environment.TEST })).rejects.toMatchObject({
      code: 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    });
    await expect(h.dispute(test.id, { env: Environment.LIVE })).rejects.toMatchObject({
      code: 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    });
    expect(h.disputes.size).toBe(0);
    expect(h.balance(Environment.LIVE).blocked).toBe(0);
  });
});

describe('Disputa: Evidencia', () => {
  it('a Evidencia leva a Disputa para UNDER_REVIEW, guarda o que foi enviado e emite dispute.evidence_submitted', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute: opened } = await h.dispute(payment.id);
    const before = h.balance();

    const { dispute } = await h.evidence(opened.id, {
      text: 'Pedido entregue com assinatura do comprador.',
      trackingCode: 'BR123456789',
      deliveredAt: new Date('2026-12-01T15:00:00.000Z'),
      orderUrl: 'https://loja.example.com/pedidos/4471',
    });

    expect(dispute.status).toBe('UNDER_REVIEW');
    expect(dispute.evidence).toMatchObject({
      text: 'Pedido entregue com assinatura do comprador.',
      trackingCode: 'BR123456789',
      deliveredAt: new Date('2026-12-01T15:00:00.000Z'),
      orderUrl: 'https://loja.example.com/pedidos/4471',
    });
    expect(dispute.evidence?.submittedAt).toBeInstanceOf(Date);
    expect(dispute.payment.id).toBe(payment.id);
    expect(h.payments.get(payment.id)?.toObject().dispute?.status).toBe('UNDER_REVIEW');
    expect(h.balance()).toEqual(before);
    expect(h.events().at(-1)).toBe('dispute.evidence_submitted');
    expect(h.outbox.at(-1)?.payload).toMatchObject({ id: opened.id, status: 'UNDER_REVIEW' });
  });

  it('aceita so o texto, e recusa texto vazio ou com mais de 2.000 caracteres', async () => {
    const h = makeHarness();
    const { dispute: opened } = await h.dispute((await h.card()).id);

    await expect(h.evidence(opened.id, { text: '   ' })).rejects.toMatchObject({
      code: 'INVALID_DISPUTE_EVIDENCE',
    });
    await expect(h.evidence(opened.id, { text: 'x'.repeat(2001) })).rejects.toMatchObject({
      code: 'INVALID_DISPUTE_EVIDENCE',
    });
    const { dispute } = await h.evidence(opened.id, { text: 'x'.repeat(2000) });

    expect(dispute.evidence).toMatchObject({
      trackingCode: null,
      deliveredAt: null,
      orderUrl: null,
    });
  });

  it('uma segunda Evidencia volta DISPUTE_NOT_OPEN', async () => {
    const h = makeHarness();
    const { dispute: opened } = await h.dispute((await h.card()).id);
    await h.evidence(opened.id, { text: 'Primeira resposta.' });
    const eventsBefore = h.events().length;

    await expect(h.evidence(opened.id, { text: 'Segunda resposta.' })).rejects.toMatchObject({
      code: 'DISPUTE_NOT_OPEN',
    });
    expect(h.disputes.get(opened.id)?.evidence?.text).toBe('Primeira resposta.');
    expect(h.events()).toHaveLength(eventsBefore);
  });

  it('passado o prazo de resposta, a Evidencia volta DISPUTE_NOT_OPEN e a Disputa segue OPEN para a perda no prazo', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
      const h = makeHarness();
      const { dispute: opened } = await h.dispute((await h.card()).id);
      const eventsBefore = h.events().length;

      vi.setSystemTime(new Date('2026-12-08T12:00:00.000Z'));

      await expect(h.evidence(opened.id, { text: 'Tarde demais.' })).rejects.toMatchObject({
        code: 'DISPUTE_NOT_OPEN',
      });
      expect(h.disputes.get(opened.id)?.status).toBe('OPEN');
      expect(h.disputes.get(opened.id)?.evidence).toBeNull();
      expect(h.events()).toHaveLength(eventsBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  it('um minuto antes do prazo, a Evidencia ainda entra', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
      const h = makeHarness();
      const { dispute: opened } = await h.dispute((await h.card()).id);

      vi.setSystemTime(new Date('2026-12-08T11:59:00.000Z'));
      const { dispute } = await h.evidence(opened.id, { text: 'No limite.' });

      expect(dispute.status).toBe('UNDER_REVIEW');
    } finally {
      vi.useRealTimers();
    }
  });

  it('outra loja ou outro ambiente nao enxergam a Disputa', async () => {
    const h = makeHarness();
    const { dispute: opened } = await h.dispute((await h.card()).id);

    await expect(
      h.evidence(opened.id, { text: 'Resposta.' }, { storeId: 'store-2' }),
    ).rejects.toMatchObject({ code: 'DISPUTE_NOT_FOUND' });
    await expect(
      h.evidence(opened.id, { text: 'Resposta.' }, { env: Environment.LIVE }),
    ).rejects.toMatchObject({ code: 'DISPUTE_NOT_FOUND' });
    expect(h.disputes.get(opened.id)?.status).toBe('OPEN');
  });
});

describe('Disputa: ganho e perda simulados', () => {
  it('ganhar devolve o valor do bloqueado ao disponivel, sem a tarifa, e emite dispute.won', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute: opened } = await h.dispute(payment.id);
    expect(h.balance()).toEqual({ available: -11500, pending: 9835, blocked: 10000 });

    const { dispute, payment: after } = await h.simulate(opened.id, 'win');

    expect(dispute.status).toBe('WON');
    expect(dispute.decision).toMatchObject({ by: 'SIMULATION', operatorId: null });
    expect(dispute.closedAt).toBeInstanceOf(Date);
    expect(h.balance()).toEqual({ available: -1500, pending: 9835, blocked: 0 });
    expect(h.ledger().at(-1)).toEqual({
      type: TransactionType.DISPUTE_WON,
      amount: 10000,
      referenceType: 'DISPUTE',
    });
    expect(after.status).toBe('CONFIRMED');
    expect(after.dispute).toEqual({
      id: opened.id,
      status: 'WON',
      reason: 'fraudulent',
      amount: 10000,
    });
    expect(h.events().at(-1)).toBe('dispute.won');
  });

  it('perder tira o valor do bloqueado de vez, sem devolver tarifa nem taxa, e emite dispute.lost', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute: opened } = await h.dispute(payment.id);
    await h.evidence(opened.id, { text: 'Entregue.' });

    const { dispute } = await h.simulate(opened.id, 'lose');

    expect(dispute.status).toBe('LOST');
    expect(dispute.evidence?.text).toBe('Entregue.');
    expect(h.balance()).toEqual({ available: -11500, pending: 9835, blocked: 0 });
    expect(h.ledger().at(-1)).toEqual({
      type: TransactionType.DISPUTE_LOST,
      amount: 10000,
      referenceType: 'DISPUTE',
    });
    expect(h.events().at(-1)).toBe('dispute.lost');
  });

  it('uma Disputa fechada recusa outro desfecho', async () => {
    const h = makeHarness();
    const { dispute: opened } = await h.dispute((await h.card()).id);
    await h.simulate(opened.id, 'lose');
    const before = h.balance();

    await expect(h.simulate(opened.id, 'win')).rejects.toMatchObject({
      code: 'INVALID_DISPUTE_TRANSITION',
    });
    await expect(h.simulate(opened.id, 'lose')).rejects.toMatchObject({
      code: 'INVALID_DISPUTE_TRANSITION',
    });
    await expect(h.evidence(opened.id, { text: 'Tarde demais.' })).rejects.toMatchObject({
      code: 'DISPUTE_NOT_OPEN',
    });
    expect(h.balance()).toEqual(before);
  });

  it('a simulacao so alcanca a Disputa do ambiente da chave', async () => {
    const h = makeHarness();
    const { dispute: opened } = await h.dispute((await h.card()).id);

    await expect(h.simulate(opened.id, 'win', Environment.LIVE)).rejects.toMatchObject({
      code: 'DISPUTE_NOT_FOUND',
    });
    expect(h.disputes.get(opened.id)?.status).toBe('OPEN');
  });
});

describe('Disputa: o estorno nos tres momentos', () => {
  it('recusa o estorno com a Disputa OPEN e UNDER_REVIEW', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute } = await h.dispute(payment.id);

    await expect(h.refund(payment.id, 1000)).rejects.toMatchObject({ code: 'PAYMENT_DISPUTED' });
    await h.evidence(dispute.id, { text: 'Entregue.' });
    await expect(h.refund(payment.id, 1000)).rejects.toMatchObject({ code: 'PAYMENT_DISPUTED' });
    expect(h.payments.get(payment.id)?.totalRefunded).toBe(0);
  });

  it('volta a estornar depois de ganhar', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute } = await h.dispute(payment.id);
    await h.simulate(dispute.id, 'win');

    const { payment: refunded } = await h.refund(payment.id, 4000);

    expect(refunded.totalRefunded).toBe(4000);
    // 4.000 de 10.000 devolvem 66 da taxa de 165: saem 3.934 do pendente.
    expect(h.balance()).toEqual({ available: -1500, pending: 5901, blocked: 0 });
  });

  it('num cartao liberado, ganhar devolve ao disponivel e o estorno volta a sair do disponivel', async () => {
    const h = makeHarness();
    const payment = await h.card();
    await h.release(payment.id);
    const { dispute } = await h.dispute(payment.id);

    await expect(h.refund(payment.id, 1000)).rejects.toMatchObject({ code: 'PAYMENT_DISPUTED' });
    const { payment: won } = await h.simulate(dispute.id, 'win');
    expect(won.status).toBe('RELEASED');
    expect(h.balance()).toEqual({ available: 8335, pending: 0, blocked: 0 });

    const { payment: refunded } = await h.refund(payment.id, 4000);

    expect(refunded.totalRefunded).toBe(4000);
    // 4.000 de 10.000 devolvem 66 da taxa de 165: saem 3.934 do disponivel.
    expect(h.balance()).toEqual({ available: 4401, pending: 0, blocked: 0 });
  });

  it('num cartao liberado, perder tira do bloqueado, o negativo fica e o estorno segue recusado', async () => {
    const h = makeHarness();
    const payment = await h.card();
    await h.release(payment.id);
    const { dispute } = await h.dispute(payment.id);

    const { payment: lost } = await h.simulate(dispute.id, 'lose');

    expect(lost.status).toBe('RELEASED');
    expect(h.balance()).toEqual({ available: -1665, pending: 0, blocked: 0 });
    await expect(h.refund(payment.id, 1000)).rejects.toMatchObject({ code: 'PAYMENT_DISPUTED' });
  });

  it('recusa o estorno depois de perder', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute } = await h.dispute(payment.id);
    await h.simulate(dispute.id, 'lose');

    await expect(h.refund(payment.id, 1000)).rejects.toMatchObject({ code: 'PAYMENT_DISPUTED' });
  });
});

describe('Disputa: saldo negativo compensado', () => {
  it('a liberacao cobre primeiro o negativo, parte e depois o todo, e grava NEGATIVE_COMPENSATED sem mover saldo de novo', async () => {
    const h = makeHarness();
    const first = await h.card();
    const second = await h.card();
    const disputed = await h.card();
    const { dispute } = await h.dispute(disputed.id);
    await h.simulate(dispute.id, 'lose');
    expect(h.balance()).toEqual({ available: -11500, pending: 29505, blocked: 0 });

    await h.release(first.id);

    // Liberou 9.835 e o negativo era 11.500: cobre 9.835, faltam 1.665.
    expect(h.balance()).toEqual({ available: -1665, pending: 19670, blocked: 0 });
    expect(h.ledger().slice(-2)).toEqual([
      { type: TransactionType.PAYMENT_RELEASED, amount: 10000, referenceType: 'PAYMENT' },
      { type: TransactionType.NEGATIVE_COMPENSATED, amount: 9835, referenceType: 'PAYMENT' },
    ]);

    await h.release(second.id);

    // Agora o negativo era 1.665, menor que os 9.835 liberados.
    expect(h.balance()).toEqual({ available: 8170, pending: 9835, blocked: 0 });
    expect(h.ledger().at(-1)).toEqual({
      type: TransactionType.NEGATIVE_COMPENSATED,
      amount: 1665,
      referenceType: 'PAYMENT',
    });
  });

  it('sem negativo antes da liberacao, nao grava compensacao', async () => {
    const h = makeHarness();
    const payment = await h.card();

    await h.release(payment.id);

    expect(h.ledger().map((entry) => entry.type)).toEqual([
      TransactionType.PAYMENT_RECEIVED,
      TransactionType.PAYMENT_RELEASED,
    ]);
  });

  it('recusa o saque com o disponivel negativo, e volta a aceitar quando a liberacao cobre', async () => {
    const h = makeHarness();
    const paid = await h.card();
    const disputed = await h.card({ amount: 2000 });
    await h.dispute(disputed.id);
    expect(h.balance().available).toBe(-3500);

    await expect(h.withdraw(1000)).rejects.toMatchObject({
      code: 'INSUFFICIENT_WITHDRAWAL_BALANCE',
    });

    await h.release(paid.id);
    expect(h.balance().available).toBe(6335);
    const { account } = await h.withdraw(5000);
    expect(account.available).toBe(1335);
  });
});

describe('Disputa: leitura', () => {
  it('lista as Disputas da loja e do ambiente, mais recente primeiro, filtrando por status e paginando', async () => {
    const h = makeHarness();
    const { dispute: first } = await h.dispute((await h.card()).id);
    const { dispute: second } = await h.dispute((await h.card()).id);
    const { dispute: third } = await h.dispute((await h.card()).id);
    await h.evidence(second.id, { text: 'Entregue.' });

    const all = await h.listDisputes.execute({
      storeId: h.store.id,
      environment: Environment.TEST,
    });
    expect(all.disputes.map((dispute) => dispute.id)).toEqual([third.id, second.id, first.id]);
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20, totalPages: 1 });
    expect(all.disputes[0].payment.id).toBe(third.paymentId);

    const open = await h.listDisputes.execute({
      storeId: h.store.id,
      environment: Environment.TEST,
      status: 'OPEN',
      page: 2,
      limit: 1,
    });
    expect(open.disputes.map((dispute) => dispute.id)).toEqual([first.id]);
    expect(open).toMatchObject({ total: 2, page: 2, limit: 1, totalPages: 2 });

    const live = await h.listDisputes.execute({
      storeId: h.store.id,
      environment: Environment.LIVE,
    });
    expect(live.total).toBe(0);
    const otherStore = await h.listDisputes.execute({
      storeId: 'store-2',
      environment: Environment.TEST,
    });
    expect(otherStore.total).toBe(0);
  });

  it('a lista diz quanto do bloqueado esta em Disputa: as abertas e as em analise, qualquer que seja o filtro', async () => {
    const h = makeHarness();
    const { dispute: open } = await h.dispute((await h.card({ amount: 10000 })).id);
    const { dispute: answered } = await h.dispute((await h.card({ amount: 4000 })).id);
    const { dispute: won } = await h.dispute((await h.card({ amount: 2500 })).id);
    const { dispute: lost } = await h.dispute((await h.card({ amount: 1200 })).id);
    await h.evidence(answered.id, { text: 'Entregue.' });
    await h.simulate(won.id, 'win');
    await h.simulate(lost.id, 'lose');

    const page = await h.listDisputes.execute({
      storeId: h.store.id,
      environment: Environment.TEST,
      status: 'WON',
      limit: 1,
    });

    expect(open.status).toBe('OPEN');
    expect(page.summary).toEqual({ heldCount: 2, heldAmount: 14000 });
    expect(h.balance().blocked).toBe(14000);

    const live = await h.listDisputes.execute({
      storeId: h.store.id,
      environment: Environment.LIVE,
    });
    expect(live.summary).toEqual({ heldCount: 0, heldAmount: 0 });
  });

  it('le uma Disputa com o resumo do pagamento, so na loja e no ambiente dela', async () => {
    const h = makeHarness();
    const payment = await h.card();
    const { dispute: opened } = await h.dispute(payment.id);

    const { dispute } = await h.getDispute.execute({
      storeId: h.store.id,
      environment: Environment.TEST,
      disputeId: opened.id,
    });
    expect(dispute).toMatchObject({
      id: opened.id,
      status: 'OPEN',
      amount: 10000,
      fee: 1500,
      payment: { id: payment.id, status: 'CONFIRMED', amount: 10000, paymentMethod: 'CREDIT_CARD' },
    });

    await expect(
      h.getDispute.execute({
        storeId: h.store.id,
        environment: Environment.LIVE,
        disputeId: opened.id,
      }),
    ).rejects.toMatchObject({ code: 'DISPUTE_NOT_FOUND' });
    await expect(
      h.getDispute.execute({
        storeId: 'store-2',
        environment: Environment.TEST,
        disputeId: opened.id,
      }),
    ).rejects.toMatchObject({ code: 'DISPUTE_NOT_FOUND' });
  });
});
