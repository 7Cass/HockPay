import { describe, expect, it, vi } from 'vitest';
import { CreatePaymentUseCase } from './create-payment.use-case';
import { OpenDisputeUseCase } from './open-dispute.use-case';
import { SubmitDisputeEvidenceUseCase } from './submit-dispute-evidence.use-case';
import { DecideDisputeUseCase } from './decide-dispute.use-case';
import { GetDisputeForOperatorUseCase } from './get-dispute-for-operator.use-case';
import { ListDisputesForOperatorUseCase } from './list-disputes-for-operator.use-case';
import { Account } from '../../domain/entities/account.entity';
import { Dispute } from '../../domain/entities/dispute.entity';
import { OperatorAuditLog } from '../../domain/entities/operator-audit-log.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { Store } from '../../domain/entities/store.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { FeePolicy } from '../services/fee-policy.service';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

/**
 * A Disputa na mesa (spec #58, ticket #62), nos casos de uso, com o banco em
 * memoria. O que se afirma e o que o operador e o lojista observam: a fila de
 * todas as lojas com os filtros, o detalhe, a decisao com o saldo, o extrato,
 * o evento e a linha da Trilha da mesa.
 *
 * Os numeros sao literais: a condicao das lojas e 1,5% + 15 centavos, entao
 * um cartao de 10.000 deixa 9.835 de liquido no pendente, e a abertura tira
 * 10.000 e a Tarifa de Disputa de 1.500 do disponivel.
 */

const FUTURE_YEAR = new Date().getUTCFullYear() + 3;

type DeskFilter = { storeId?: string; environment?: Environment; statuses?: string[] };

function makeStore(id: string, name: string): Store {
  return Store.reconstitute({
    id,
    merchantId: `merchant-of-${id}`,
    name,
    slug: id,
    isActive: true,
    liveStatus: StoreLiveStatus.APPROVED,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 2 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

function makeHarness() {
  const stores = new Map<string, Store>([
    ['store-1', makeStore('store-1', 'Atelie Corvo')],
    ['store-2', makeStore('store-2', 'Loja Norte')],
  ]);
  const accounts = new Map<string, Account>();
  const accountOf = (storeId: string, environment: Environment) => {
    const key = `${storeId}:${environment}`;
    if (!accounts.has(key)) accounts.set(key, Account.create({ storeId, environment }));
    return accounts.get(key)!;
  };
  const payments = new Map<string, Payment>();
  const disputes = new Map<string, Dispute>();
  const transactions: Transaction[] = [];
  const outbox: OutboxEvent[] = [];
  const trail: OperatorAuditLog[] = [];
  // Mais recente primeiro, como o repositorio de verdade.
  const matching = (filter: DeskFilter) =>
    [...disputes.values()]
      .filter(
        (dispute) =>
          (!filter.storeId || dispute.storeId === filter.storeId) &&
          (!filter.environment || dispute.environment === filter.environment) &&
          (!filter.statuses?.length || filter.statuses.includes(dispute.status)),
      )
      .reverse();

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
      findByIdsAndStoreId: async (ids: string[], storeId: string) =>
        ids
          .map((id) => payments.get(id))
          .filter((payment): payment is Payment => payment?.storeId === storeId),
    },
    pixChargeRepository: { save: async () => {}, update: async () => {} },
    customerRepository: {
      findByExternalId: async () => null,
      findByDocument: async () => null,
      findById: async () => null,
      save: async () => {},
      update: async () => {},
    },
    storeRepository: {
      findById: async (id: string) => stores.get(id) ?? null,
      findByIds: async (ids: string[]) =>
        ids.map((id) => stores.get(id)).filter((store): store is Store => !!store),
    },
    accountRepository: {
      findByStoreIdAndEnvironment: async (storeId: string, env: Environment) =>
        accountOf(storeId, env),
      findByStoreIdAndEnvironmentForUpdate: async (storeId: string, env: Environment) =>
        accountOf(storeId, env),
      update: async () => {},
    },
    transactionRepository: { save: async (t: Transaction) => void transactions.push(t) },
    receiptRepository: { incrementCounter: async () => 1, save: async () => {} },
    outboxWriter: { save: async (event: OutboxEvent) => void outbox.push(event) },
    refundRepository: { save: async () => {}, findByPaymentId: async () => [] },
    disputeRepository: {
      create: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
      update: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
      findById: async (id: string) => disputes.get(id) ?? null,
      findByIdForUpdate: async (id: string) => disputes.get(id) ?? null,
      findByPaymentId: async (paymentId: string) =>
        [...disputes.values()].find((dispute) => dispute.paymentId === paymentId) ?? null,
      listAcrossStores: async (filter: DeskFilter & { limit: number; offset: number }) =>
        matching(filter).slice(filter.offset, filter.offset + filter.limit),
      countAcrossStores: async (filter: DeskFilter) => matching(filter).length,
    },
    operatorAuditLogRepository: { append: async (log: OperatorAuditLog) => void trail.push(log) },
  };

  const unitOfWork = { execute: async (work: any) => work(repos) } as any;
  const createPayment = new CreatePaymentUseCase(
    unitOfWork,
    { generate: vi.fn(async () => ({ qrCodeBase64: 'qr', copyPaste: 'cc', txId: 'tx' })) },
    { scheduleExpiration: vi.fn(), cancelExpiration: vi.fn() },
    new FeePolicy(),
    'pix@hockpay.dev',
  );
  const openDispute = new OpenDisputeUseCase(unitOfWork);
  const submitEvidence = new SubmitDisputeEvidenceUseCase(unitOfWork);
  const decideDispute = new DecideDisputeUseCase(unitOfWork);
  const listForDesk = new ListDisputesForOperatorUseCase(unitOfWork);
  const getForDesk = new GetDisputeForOperatorUseCase(unitOfWork);

  /** Um cartao de 10.000 aprovado e disputado, ainda OPEN. */
  async function disputed(
    scope: { storeId?: string; environment?: Environment } = {},
  ): Promise<Dispute> {
    const storeId = scope.storeId ?? 'store-1';
    const environment = scope.environment ?? Environment.TEST;
    const { payment } = await createPayment.execute({
      storeId,
      amount: 10000,
      description: 'Camiseta',
      customer: { name: 'Ana Ribeiro', email: 'ana@example.com' },
      environment,
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: {
        number: '4242424242424242',
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: '123',
        holderName: 'ANA RIBEIRO',
      },
    });
    if (environment === Environment.LIVE) {
      // A simulacao so abre em TEST; em LIVE quem abre e o worker. Aqui a
      // Disputa LIVE so precisa existir para a fila.
      const dispute = Dispute.open({ storeId, environment, paymentId: payment.id, amount: 10000 });
      disputes.set(dispute.id, dispute);
      return dispute;
    }
    const { dispute } = await openDispute.execute({
      storeId,
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });
    return disputes.get(dispute.id)!;
  }

  /** Uma Disputa ja respondida pelo lojista: UNDER_REVIEW, a que a mesa decide. */
  async function underReview(
    scope: { storeId?: string; environment?: Environment } = {},
  ): Promise<Dispute> {
    const dispute = await disputed(scope);
    await submitEvidence.execute({
      storeId: dispute.storeId,
      environment: dispute.environment,
      disputeId: dispute.id,
      evidence: { text: 'Entregue com rastreio.', trackingCode: 'BR123' },
    });
    return disputes.get(dispute.id)!;
  }

  function decide(
    disputeId: string,
    outcome: 'WON' | 'LOST',
    extra: { reason?: string; operatorId?: string; environment?: Environment } = {},
  ) {
    return decideDispute.execute({
      operatorId: extra.operatorId ?? 'operator-1',
      disputeId,
      outcome,
      environment: extra.environment ?? Environment.TEST,
      reason: 'reason' in extra ? extra.reason : 'Rastreio confirma a entrega.',
      requestId: 'req-1',
    });
  }

  const balance = (storeId = 'store-1', env = Environment.TEST) => {
    const account = accountOf(storeId, env);
    return { available: account.available, pending: account.pending, blocked: account.blocked };
  };
  const ledger = () =>
    transactions.map((t) => ({ type: t.type, amount: t.amount, referenceType: t.referenceType }));
  const events = () => outbox.map((event) => event.eventType);

  return {
    disputes,
    trail,
    listForDesk,
    getForDesk,
    disputed,
    underReview,
    decide,
    balance,
    ledger,
    events,
  };
}

describe('Disputa na mesa: decisao', () => {
  it('decide WON uma Disputa UNDER_REVIEW: o operador e o autor, o motivo fica gravado, o valor volta ao disponivel e sai dispute.won', async () => {
    const h = makeHarness();
    const opened = await h.underReview();
    expect(h.balance()).toEqual({ available: -11500, pending: 9835, blocked: 10000 });

    const { dispute, payment } = await h.decide(opened.id, 'WON', { operatorId: 'operator-7' });

    expect(dispute.status).toBe('WON');
    expect(dispute.decision).toMatchObject({
      by: 'OPERATOR',
      operatorId: 'operator-7',
      reason: 'Rastreio confirma a entrega.',
    });
    expect(dispute.closedAt).toBeInstanceOf(Date);
    expect(dispute.evidence?.trackingCode).toBe('BR123');
    expect(payment.dispute).toEqual({
      id: opened.id,
      status: 'WON',
      reason: 'fraudulent',
      amount: 10000,
    });
    expect(h.balance()).toEqual({ available: -1500, pending: 9835, blocked: 0 });
    expect(h.ledger().at(-1)).toEqual({
      type: TransactionType.DISPUTE_WON,
      amount: 10000,
      referenceType: 'DISPUTE',
    });
    expect(h.events().at(-1)).toBe('dispute.won');
  });

  it('decide LOST: o valor sai do bloqueado de vez, a tarifa fica, e sai dispute.lost', async () => {
    const h = makeHarness();
    const opened = await h.underReview();

    const { dispute } = await h.decide(opened.id, 'LOST');

    expect(dispute.status).toBe('LOST');
    expect(dispute.decision).toMatchObject({ by: 'OPERATOR', operatorId: 'operator-1' });
    expect(h.balance()).toEqual({ available: -11500, pending: 9835, blocked: 0 });
    expect(h.ledger().at(-1)).toEqual({
      type: TransactionType.DISPUTE_LOST,
      amount: 10000,
      referenceType: 'DISPUTE',
    });
    expect(h.events().at(-1)).toBe('dispute.lost');
  });

  it('grava a decisao na Trilha da mesa, com operador, desfecho, motivo e a Disputa', async () => {
    const h = makeHarness();
    const won = await h.underReview();
    const lost = await h.underReview();

    await h.decide(won.id, 'WON', { operatorId: 'operator-7', reason: '  Entrega comprovada.  ' });
    await h.decide(lost.id, 'LOST', { reason: 'Sem prova de entrega.' });

    expect(h.trail.map((line) => line.toObject())).toEqual([
      expect.objectContaining({
        operatorId: 'operator-7',
        action: 'store.dispute_won',
        targetType: 'store',
        targetId: 'store-1',
        before: { disputeStatus: 'UNDER_REVIEW' },
        after: {
          disputeId: won.id,
          paymentId: won.paymentId,
          environment: 'TEST',
          disputeStatus: 'WON',
          amount: 10000,
        },
        reason: 'Entrega comprovada.',
        requestId: 'req-1',
      }),
      expect.objectContaining({
        operatorId: 'operator-1',
        action: 'store.dispute_lost',
        after: expect.objectContaining({ disputeId: lost.id, disputeStatus: 'LOST' }),
        reason: 'Sem prova de entrega.',
      }),
    ]);
    expect(h.disputes.get(won.id)?.decision?.reason).toBe('Entrega comprovada.');
  });

  it('recusa decidir sem motivo, ou com motivo em branco, e nada se move', async () => {
    const h = makeHarness();
    const opened = await h.underReview();
    const before = h.balance();

    for (const reason of [undefined, '', '   ']) {
      await expect(h.decide(opened.id, 'WON', { reason })).rejects.toMatchObject({
        code: 'OPERATOR_DECISION_REASON_REQUIRED',
      });
    }

    expect(h.disputes.get(opened.id)?.status).toBe('UNDER_REVIEW');
    expect(h.balance()).toEqual(before);
    expect(h.trail).toEqual([]);
  });

  it('recusa decidir uma Disputa OPEN: o lojista ainda tem o prazo inteiro', async () => {
    const h = makeHarness();
    const opened = await h.disputed();
    const before = h.balance();

    for (const outcome of ['WON', 'LOST'] as const) {
      await expect(h.decide(opened.id, outcome)).rejects.toMatchObject({
        code: 'DISPUTE_NOT_UNDER_REVIEW',
      });
    }

    expect(h.disputes.get(opened.id)?.status).toBe('OPEN');
    expect(h.balance()).toEqual(before);
    expect(h.events().at(-1)).toBe('dispute.opened');
    expect(h.trail).toEqual([]);
  });

  it('recusa decidir de novo uma Disputa ja fechada', async () => {
    const h = makeHarness();
    const opened = await h.underReview();
    await h.decide(opened.id, 'LOST');
    const before = h.balance();

    await expect(h.decide(opened.id, 'WON')).rejects.toMatchObject({
      code: 'DISPUTE_NOT_UNDER_REVIEW',
    });

    expect(h.disputes.get(opened.id)?.status).toBe('LOST');
    expect(h.balance()).toEqual(before);
    expect(h.trail).toHaveLength(1);
  });

  it('recusa quando o ambiente confirmado nao e o da Disputa, e uma Disputa que nao existe', async () => {
    const h = makeHarness();
    const opened = await h.underReview();

    await expect(
      h.decide(opened.id, 'WON', { environment: Environment.LIVE }),
    ).rejects.toMatchObject({ code: 'LIVE_ENVIRONMENT_NOT_ALLOWED' });
    await expect(h.decide('nao-existe', 'WON')).rejects.toMatchObject({
      code: 'DISPUTE_NOT_FOUND',
    });

    expect(h.disputes.get(opened.id)?.status).toBe('UNDER_REVIEW');
    expect(h.trail).toEqual([]);
  });
});

describe('Disputa na mesa: fila e detalhe', () => {
  it('lista as Disputas de todas as lojas e dos dois ambientes, mais recente primeiro, com a loja e o pagamento', async () => {
    const h = makeHarness();
    const first = await h.disputed();
    const second = await h.underReview({ storeId: 'store-2' });
    const third = await h.disputed({ storeId: 'store-2', environment: Environment.LIVE });

    const page = await h.listForDesk.execute({});

    expect(page.data.map((item) => item.id)).toEqual([third.id, second.id, first.id]);
    expect(page).toMatchObject({ total: 3, limit: 50, offset: 0 });
    expect(page.data[1]).toMatchObject({
      status: 'UNDER_REVIEW',
      environment: 'TEST',
      store: { id: 'store-2', name: 'Loja Norte', slug: 'store-2' },
      payment: { id: second.paymentId, amount: 10000, paymentMethod: 'CREDIT_CARD' },
    });
    expect(page.data[2].store.name).toBe('Atelie Corvo');
  });

  it('filtra por status, ambiente e loja, e pagina com o total do filtro', async () => {
    const h = makeHarness();
    const open1 = await h.disputed();
    const review1 = await h.underReview();
    const review2 = await h.underReview({ storeId: 'store-2' });
    const live = await h.disputed({ environment: Environment.LIVE });
    const closed = await h.underReview();
    await h.decide(closed.id, 'LOST');

    const ids = async (filter: Parameters<typeof h.listForDesk.execute>[0]) =>
      (await h.listForDesk.execute(filter)).data.map((item) => item.id);

    expect(await ids({ statuses: ['UNDER_REVIEW'] })).toEqual([review2.id, review1.id]);
    expect(await ids({ environment: Environment.LIVE })).toEqual([live.id]);
    expect(await ids({ storeId: 'store-2' })).toEqual([review2.id]);
    // A contagem da loja na mesa: OPEN e UNDER_REVIEW, no ambiente pedido.
    const active = await h.listForDesk.execute({
      storeId: 'store-1',
      environment: Environment.TEST,
      statuses: ['OPEN', 'UNDER_REVIEW'],
      limit: 1,
    });
    expect(active.total).toBe(2);
    expect(active.data.map((item) => item.id)).toEqual([review1.id]);
    expect(await ids({ storeId: 'store-1', environment: Environment.TEST, offset: 2 })).toEqual([
      open1.id,
    ]);
  });

  it('le o detalhe de qualquer loja com o pagamento, o motivo cru, o prazo e a Evidencia, sem escrever na Trilha', async () => {
    const h = makeHarness();
    const opened = await h.underReview({ storeId: 'store-2' });

    const { dispute } = await h.getForDesk.execute({ disputeId: opened.id });

    expect(dispute).toMatchObject({
      id: opened.id,
      reason: 'fraudulent',
      status: 'UNDER_REVIEW',
      amount: 10000,
      fee: 1500,
      respondBy: opened.respondBy,
      evidence: { text: 'Entregue com rastreio.', trackingCode: 'BR123' },
      store: { id: 'store-2', name: 'Loja Norte' },
      payment: { id: opened.paymentId, status: 'CONFIRMED' },
    });
    expect(h.trail).toEqual([]);
    await expect(h.getForDesk.execute({ disputeId: 'nao-existe' })).rejects.toMatchObject({
      code: 'DISPUTE_NOT_FOUND',
    });
  });
});
