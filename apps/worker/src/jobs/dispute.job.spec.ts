import { Logger } from '@nestjs/common';
import {
  Account,
  CardBrand,
  Dispute,
  Environment,
  LoseOverdueDisputeUseCase,
  OpenScheduledDisputeUseCase,
  OutboxEvent,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Transaction,
} from '@hockpay/core';
import { DisputeJob } from './dispute.job';

/**
 * O DisputeJob pelo que ele faz acontecer (spec #58, ticket #60): os casos de
 * uso de verdade do core, com o banco em memoria. O que se afirma e o que o
 * lojista e o integrador veriam: a Disputa, o saldo, o extrato e os eventos.
 * As consultas do job (marcador vencido, prazo vencido) sao simuladas aqui; a
 * query de verdade passa pelo smoke:dispute.
 *
 * Os valores sao literais: um cartao de 10.000 com 165 de taxa, e a Tarifa de
 * Disputa de 1.500.
 */

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const STORE_ID = 'store-1';

function makeHarness() {
  const payments = new Map<string, Payment>();
  const disputes = new Map<string, Dispute>();
  const accounts = new Map<Environment, Account>([
    [Environment.TEST, Account.create({ storeId: STORE_ID, environment: Environment.TEST })],
    [Environment.LIVE, Account.create({ storeId: STORE_ID, environment: Environment.LIVE })],
  ]);
  const transactions: Transaction[] = [];
  const outbox: OutboxEvent[] = [];
  /** Ids cujo lock falha, para provar que um erro nao para os outros. */
  const broken = new Set<string>();
  /**
   * O marcador como o banco o guarda: a escrita so vale quando a transacao
   * termina sem erro. Sem isso, um erro depois de apagar o marcador passaria
   * por "so apagou".
   */
  const markers = new Map<string, Date | undefined>();
  let staged: Array<() => void> = [];

  const lockPayment = async (id: string) => {
    if (broken.has(id)) throw new Error(`lock failed for ${id}`);
    return payments.get(id) ?? null;
  };

  const paymentRepository = {
    findByIdForUpdate: lockPayment,
    findByIdAndStoreIdForUpdate: lockPayment,
    findByIdsAndStoreId: async (ids: string[]) =>
      ids.map((id) => payments.get(id)).filter((payment): payment is Payment => !!payment),
    update: async (payment: Payment) => {
      const marker = payment.disputeScheduledAt;
      staged.push(() => markers.set(payment.id, marker));
    },
    // Simula a query: marcador preenchido e vencido.
    findDueScheduledDisputes: async (now: Date, take: number) =>
      [...payments.values()]
        .filter((payment) => {
          const marker = markers.get(payment.id);
          return marker !== undefined && marker.getTime() <= now.getTime();
        })
        .slice(0, take)
        .map((payment) => ({ id: payment.id, storeId: payment.storeId })),
  };

  const disputeRepository = {
    create: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
    update: async (dispute: Dispute) => void disputes.set(dispute.id, dispute),
    findByIdForUpdate: async (id: string) => {
      if (broken.has(id)) throw new Error(`lock failed for ${id}`);
      return disputes.get(id) ?? null;
    },
    findByPaymentId: async (paymentId: string) =>
      [...disputes.values()].find((dispute) => dispute.paymentId === paymentId) ?? null,
    // Simula a query: OPEN com o prazo vencido.
    findOverdueOpen: async (now: Date, take: number) =>
      [...disputes.values()]
        .filter(
          (dispute) => dispute.status === 'OPEN' && dispute.respondBy.getTime() <= now.getTime(),
        )
        .slice(0, take)
        .map((dispute) => ({ id: dispute.id })),
  };

  const repos = {
    paymentRepository,
    disputeRepository,
    accountRepository: {
      findByStoreIdAndEnvironmentForUpdate: async (_storeId: string, env: Environment) =>
        accounts.get(env) ?? null,
      update: async () => {},
    },
    transactionRepository: { save: async (t: Transaction) => void transactions.push(t) },
    outboxWriter: { save: async (event: OutboxEvent) => void outbox.push(event) },
  };
  const unitOfWork = {
    execute: async (work: (r: unknown) => unknown) => {
      staged = [];
      const result = await work(repos);
      staged.forEach((commit) => commit());
      return result;
    },
  } as never;

  const job = new DisputeJob(
    paymentRepository as never,
    disputeRepository as never,
    new OpenScheduledDisputeUseCase(unitOfWork),
    new LoseOverdueDisputeUseCase(unitOfWork),
  );

  /** Um cartao aprovado ha 3 minutos, com o marcador onde o teste pedir. */
  function card(
    input: {
      environment?: Environment;
      disputeScheduledAt?: Date;
      totalRefunded?: number;
      status?: PaymentStatus;
    } = {},
  ): Payment {
    const paidAt = new Date(Date.now() - 3 * MINUTE_MS);
    const payment = Payment.reconstitute({
      id: crypto.randomUUID(),
      storeId: STORE_ID,
      amount: 10000,
      fee: 165,
      netAmount: 9835,
      currency: 'BRL',
      status: input.status ?? PaymentStatus.CONFIRMED,
      environment: input.environment ?? Environment.TEST,
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: { brand: CardBrand.VISA, last4: '0259', expMonth: 12, expYear: 2030 },
      totalRefunded: input.totalRefunded ?? 0,
      paidAt,
      disputeScheduledAt: input.disputeScheduledAt,
      createdAt: paidAt,
      updatedAt: paidAt,
    });
    payments.set(payment.id, payment);
    markers.set(payment.id, payment.disputeScheduledAt);
    return payment;
  }

  /** Uma Disputa aberta ha `ageMs`, com o valor ja retido, como a abertura deixa. */
  function openedDispute(ageMs: number, environment = Environment.TEST): Dispute {
    const payment = card({ environment });
    const dispute = Dispute.open({
      storeId: STORE_ID,
      environment,
      paymentId: payment.id,
      amount: 10000,
      openedAt: new Date(Date.now() - ageMs),
    });
    accounts.get(environment)!.holdForDispute(dispute.amount);
    disputes.set(dispute.id, dispute);
    return dispute;
  }

  const balance = (env = Environment.TEST) => {
    const account = accounts.get(env)!;
    return { available: account.available, pending: account.pending, blocked: account.blocked };
  };
  const ledger = () => transactions.map((t) => `${t.type} ${t.amount} ${t.referenceType}`);
  const events = () => outbox.map((event) => event.eventType);
  const marker = (paymentId: string) => markers.get(paymentId);
  /** Grava o marcador que o teste pos na entidade, como se ja estivesse no banco. */
  const store = (payment: Payment) => markers.set(payment.id, payment.disputeScheduledAt);
  const disputeOf = (paymentId: string) =>
    [...disputes.values()].find((dispute) => dispute.paymentId === paymentId);

  return {
    job,
    paymentRepository,
    payments,
    disputes,
    broken,
    outbox,
    card,
    openedDispute,
    balance,
    ledger,
    events,
    disputeOf,
    marker,
    store,
  };
}

describe('DisputeJob: abertura agendada', () => {
  it.each([Environment.TEST, Environment.LIVE])(
    'em %s abre a Disputa do marcador vencido como a simulacao abre, e apaga o marcador',
    async (environment) => {
      const h = makeHarness();
      const payment = h.card({
        environment,
        totalRefunded: 2500,
        disputeScheduledAt: new Date(Date.now() - MINUTE_MS),
      });

      await h.job.handleDisputes();

      const dispute = h.disputeOf(payment.id);
      expect(dispute).toMatchObject({
        status: 'OPEN',
        reason: 'fraudulent',
        amount: 7500,
        fee: 1500,
        environment,
      });
      expect(h.balance(environment)).toEqual({ available: -9000, pending: 0, blocked: 7500 });
      expect(h.ledger()).toEqual(['DISPUTE_OPENED 7500 DISPUTE', 'FEE_CHARGED 1500 DISPUTE']);
      expect(h.events()).toEqual(['dispute.opened']);
      expect(h.outbox[0].payload).toMatchObject({
        id: dispute!.id,
        status: 'OPEN',
        payment: { id: payment.id, status: 'CONFIRMED', totalRefunded: 2500 },
      });
      expect(h.marker(payment.id)).toBeUndefined();
    },
  );
});

describe('DisputeJob: o marcador sem Disputa a abrir', () => {
  it('num pagamento totalmente estornado so apaga o marcador', async () => {
    const h = makeHarness();
    const payment = h.card({
      status: PaymentStatus.REFUNDED,
      totalRefunded: 10000,
      disputeScheduledAt: new Date(Date.now() - MINUTE_MS),
    });

    await h.job.handleDisputes();

    expect(h.disputes.size).toBe(0);
    expect(h.balance()).toEqual({ available: 0, pending: 0, blocked: 0 });
    expect(h.ledger()).toEqual([]);
    expect(h.events()).toEqual([]);
    expect(h.marker(payment.id)).toBeUndefined();
  });

  it('num pagamento que ja tem Disputa so apaga o marcador', async () => {
    const h = makeHarness();
    const existing = h.openedDispute(DAY_MS);
    const payment = h.payments.get(existing.paymentId)!;
    payment.scheduleDispute(MINUTE_MS);
    h.store(payment);
    const before = h.balance();

    await h.job.handleDisputes();

    expect(h.disputes.size).toBe(1);
    expect(h.balance()).toEqual(before);
    expect(h.events()).toEqual([]);
    expect(h.marker(payment.id)).toBeUndefined();
  });

  it('nao toca no marcador que ainda nao venceu', async () => {
    const h = makeHarness();
    const scheduledAt = new Date(Date.now() + MINUTE_MS);
    const payment = h.card({ disputeScheduledAt: scheduledAt });

    await h.job.handleDisputes();

    expect(h.disputes.size).toBe(0);
    expect(h.marker(payment.id)).toEqual(scheduledAt);
  });
});

describe('DisputeJob: perda no prazo', () => {
  it.each([Environment.TEST, Environment.LIVE])(
    'em %s fecha como LOST, pelo sistema, a Disputa OPEN com o prazo vencido',
    async (environment) => {
      const h = makeHarness();
      const dispute = h.openedDispute(7 * DAY_MS + MINUTE_MS, environment);

      await h.job.handleDisputes();

      const lost = h.disputes.get(dispute.id)!;
      expect(lost.status).toBe('LOST');
      // O motivo diz a mesa e a trilha por que o sistema decidiu.
      expect(lost.decision).toMatchObject({
        by: 'SYSTEM',
        operatorId: null,
        reason: 'Prazo de resposta vencido sem Evidencia',
      });
      expect(lost.closedAt).toBeInstanceOf(Date);
      expect(h.balance(environment)).toEqual({ available: -10000, pending: 0, blocked: 0 });
      expect(h.ledger()).toEqual(['DISPUTE_LOST 10000 DISPUTE']);
      expect(h.events()).toEqual(['dispute.lost']);
      expect(h.outbox[0].payload).toMatchObject({
        id: dispute.id,
        status: 'LOST',
        decision: { by: 'SYSTEM', reason: 'Prazo de resposta vencido sem Evidencia' },
        payment: { id: dispute.paymentId, status: 'CONFIRMED' },
      });
    },
  );

  it('nao toca na Disputa UNDER_REVIEW com o prazo vencido, nem na OPEN ainda no prazo', async () => {
    const h = makeHarness();
    const answered = h.openedDispute(7 * DAY_MS + MINUTE_MS);
    // Respondida dentro do prazo: no dia em que abriu.
    answered.submitEvidence({ text: 'Entregue.' }, answered.openedAt);
    const inTime = h.openedDispute(7 * DAY_MS - MINUTE_MS);
    const before = h.balance();

    await h.job.handleDisputes();

    expect(h.disputes.get(answered.id)?.status).toBe('UNDER_REVIEW');
    expect(h.disputes.get(inTime.id)?.status).toBe('OPEN');
    expect(h.balance()).toEqual(before);
    expect(h.events()).toEqual([]);
  });
});

describe('DisputeJob: execucao', () => {
  it('uma falha num pagamento ou numa Disputa nao impede os outros', async () => {
    const h = makeHarness();
    const due = new Date(Date.now() - MINUTE_MS);
    const failing = h.card({ disputeScheduledAt: due });
    const opening = h.card({ disputeScheduledAt: due });
    const failingDispute = h.openedDispute(8 * DAY_MS);
    const losing = h.openedDispute(8 * DAY_MS);
    h.broken.add(failing.id);
    h.broken.add(failingDispute.id);

    await h.job.handleDisputes();

    expect(h.disputeOf(opening.id)?.status).toBe('OPEN');
    expect(h.disputes.get(losing.id)?.status).toBe('LOST');
    expect(h.disputeOf(failing.id)).toBeUndefined();
    expect(h.marker(failing.id)).toEqual(due);
    expect(h.disputes.get(failingDispute.id)?.status).toBe('OPEN');
    expect(h.events()).toEqual(['dispute.opened', 'dispute.lost']);
  });

  it('com o cron-guard, uma segunda execucao nao roda enquanto a primeira nao termina', async () => {
    const h = makeHarness();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const lookup = jest
      .spyOn(h.paymentRepository, 'findDueScheduledDisputes')
      .mockImplementationOnce(async () => {
        await gate;
        return [];
      });

    const first = h.job.handleDisputes();
    await h.job.handleDisputes();
    release();
    await first;

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      'Skipping DisputeJob; previous run still active',
    );
  });

  it('agenda com WORKER_CRON_DISPUTES, a cada minuto por padrao', () => {
    const registerCronJob = jest.fn();
    const job = new DisputeJob(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { registerCronJob } as never,
    );

    job.onModuleInit();

    expect(registerCronJob).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'DisputeJob',
        envName: 'WORKER_CRON_DISPUTES',
        defaultExpression: '* * * * *',
      }),
    );
  });
});
