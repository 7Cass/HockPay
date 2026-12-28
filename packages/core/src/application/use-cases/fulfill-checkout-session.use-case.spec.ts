import { describe, expect, it, vi } from 'vitest';
import {
  FulfillCheckoutSessionUseCase,
  IFulfillCheckoutSessionInput,
} from './fulfill-checkout-session.use-case';
import { CreatePaymentUseCase } from './create-payment.use-case';
import { Account } from '../../domain/entities/account.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { Store } from '../../domain/entities/store.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { FeePolicy } from '../services/fee-policy.service';
import {
  CheckoutSession,
  CustomerCollectionMode,
} from '../../domain/entities/checkout-session.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { CheckoutSessionExpiredError } from '../../domain/errors/checkout-session-expired.error';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

describe('FulfillCheckoutSessionUseCase', () => {
  function makeUseCase(
    session: CheckoutSession | null,
    overrides: {
      save?: ReturnType<typeof vi.fn>;
      createPayment?: Record<string, unknown>;
      claimOpenByToken?: ReturnType<typeof vi.fn>;
      findByToken?: ReturnType<typeof vi.fn>;
    } = {},
  ) {
    const sessionRepository = {
      claimOpenByToken: overrides.claimOpenByToken ?? vi.fn().mockResolvedValue(session),
      findByToken: overrides.findByToken ?? vi.fn().mockResolvedValue(session),
      expireOpenByToken: vi.fn(),
      save: overrides.save ?? vi.fn(),
    };
    const unitOfWork = {
      execute: vi.fn((work) =>
        work({
          checkoutSessionRepository: sessionRepository,
          paymentRepository: { findById: vi.fn().mockResolvedValue(null) },
        } as any),
      ),
    };
    const createPaymentUseCase = {
      execute: vi.fn(),
      executeInTransaction: vi.fn().mockResolvedValue({
        payment: {
          id: 'payment-1',
          expiresAt: session?.expiresAt ?? new Date(),
        },
        customerCreated: false,
      }),
      scheduleExpirationAfterCommit: vi.fn(),
      ...overrides.createPayment,
    };

    return {
      useCase: new FulfillCheckoutSessionUseCase(unitOfWork, createPaymentUseCase as any),
      unitOfWork,
      sessionRepository,
      createPaymentUseCase,
    };
  }

  it('rejects identified checkout sessions without a document', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.IDENTIFIED,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const { useCase, createPaymentUseCase } = makeUseCase(session);

    await expect(
      useCase.execute({
        token: 'token',
        customer: {},
        environment: Environment.TEST,
      }),
    ).rejects.toThrow('Customer document is required');
    expect(createPaymentUseCase.executeInTransaction).not.toHaveBeenCalled();
  });

  it('accepts guest checkout sessions without a document', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.GUEST,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const { useCase, sessionRepository, createPaymentUseCase, unitOfWork } = makeUseCase(session);

    const result = await useCase.execute({
      token: 'token',
      customer: { name: 'Visitante' },
      environment: Environment.TEST,
    });

    expect(unitOfWork.execute).toHaveBeenCalledTimes(1);
    expect(createPaymentUseCase.execute).not.toHaveBeenCalled();
    expect(createPaymentUseCase.executeInTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: { name: 'Visitante' },
      }),
      expect.any(Object),
    );
    expect(createPaymentUseCase.scheduleExpirationAfterCommit).toHaveBeenCalled();
    expect(sessionRepository.save).toHaveBeenCalled();
    expect(result.paymentId).toBe('payment-1');
  });

  it('resolves hidden prefilled fields server-side before creating the payment', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.IDENTIFIED,
      prefillCustomer: {
        externalId: 'cust_123',
        document: '52998224725',
        email: 'prefilled@example.com',
      },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const { useCase, createPaymentUseCase } = makeUseCase(session);

    await useCase.execute({
      token: 'token',
      customer: {
        document: '11111111111',
        name: 'Comprador',
        email: 'override@example.com',
      },
      environment: Environment.TEST,
    });

    expect(createPaymentUseCase.executeInTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: {
          externalId: 'cust_123',
          document: '52998224725',
          name: 'Comprador',
          email: 'prefilled@example.com',
        },
      }),
      expect.any(Object),
    );
  });

  it('does not create a payment when the session cannot be claimed', async () => {
    const completedSession = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      paymentId: 'payment-existing',
      status: 'COMPLETED',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const { useCase, createPaymentUseCase } = makeUseCase(null, {
      findByToken: vi.fn().mockResolvedValue(completedSession),
    });

    const result = await useCase.execute({
      token: 'token',
      customer: { document: '52998224725' },
      environment: Environment.TEST,
    });

    expect(result).toEqual({
      sessionId: completedSession.id,
      sessionStatus: 'COMPLETED',
      paymentId: 'payment-existing',
      payment: undefined,
    });
    expect(createPaymentUseCase.executeInTransaction).not.toHaveBeenCalled();
    expect(createPaymentUseCase.scheduleExpirationAfterCommit).not.toHaveBeenCalled();
  });

  it('does not schedule payment expiration when saving the fulfilled session fails', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.GUEST,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const { useCase, createPaymentUseCase } = makeUseCase(session, {
      save: vi.fn().mockRejectedValue(new Error('session save failed')),
    });

    await expect(
      useCase.execute({
        token: 'token',
        customer: { name: 'Visitante' },
        environment: Environment.TEST,
      }),
    ).rejects.toThrow('session save failed');

    expect(createPaymentUseCase.executeInTransaction).toHaveBeenCalledTimes(1);
    expect(createPaymentUseCase.scheduleExpirationAfterCommit).not.toHaveBeenCalled();
  });

  it('creates a single payment when the same checkout session is fulfilled twice', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.GUEST,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const claimOpenByToken = vi.fn().mockResolvedValueOnce(session).mockResolvedValueOnce(null);
    const findByToken = vi.fn(async () => session);
    const { useCase, createPaymentUseCase } = makeUseCase(session, {
      claimOpenByToken,
      findByToken,
    });

    const first = await useCase.execute({
      token: 'token',
      customer: { name: 'Visitante' },
      environment: Environment.TEST,
    });
    const second = await useCase.execute({
      token: 'token',
      customer: { name: 'Visitante' },
      environment: Environment.TEST,
    });

    expect(first.paymentId).toBe('payment-1');
    expect(second.paymentId).toBe(first.paymentId);
    expect(createPaymentUseCase.executeInTransaction).toHaveBeenCalledTimes(1);
  });

  it('commits the expiration of an expired session before refusing it', async () => {
    const session = CheckoutSession.create({
      storeId: 'store-1',
      amount: 7990,
      checkoutToken: 'token',
      customerCollectionMode: CustomerCollectionMode.GUEST,
      expiresAt: new Date(Date.now() - 60_000),
    });
    const { useCase, sessionRepository, unitOfWork, createPaymentUseCase } = makeUseCase(session, {
      claimOpenByToken: vi.fn().mockResolvedValue(null),
    });
    // Rollback em throw, como o $transaction do Prisma.
    let committed = false;
    unitOfWork.execute.mockImplementation(async (work: any) => {
      const result = await work({ checkoutSessionRepository: sessionRepository });
      committed = true;
      return result;
    });

    await expect(
      useCase.execute({ token: 'token', customer: {}, environment: Environment.TEST }),
    ).rejects.toBeInstanceOf(CheckoutSessionExpiredError);

    expect(sessionRepository.expireOpenByToken).toHaveBeenCalledWith('token', expect.any(Date));
    expect(committed).toBe(true);
    expect(createPaymentUseCase.executeInTransaction).not.toHaveBeenCalled();
    expect(createPaymentUseCase.scheduleExpirationAfterCommit).not.toHaveBeenCalled();
  });
});

/**
 * Tentativas de cartao no checkout hospedado, com o banco em memoria e o caso
 * de uso de criar pagamento de verdade. O que se afirma e o que o comprador e
 * o integrador veem: a sessao aberta ou fechada, o pagamento de cada
 * tentativa, o evento, o saldo. Os numeros sao os do catalogo publico de
 * Cartoes de teste (RUNBOOK), escritos aqui como literais.
 */
const FUTURE_YEAR = new Date().getUTCFullYear() + 3;
const APPROVED_VISA = '4242424242424242';
const INSUFFICIENT_FUNDS = '4000000000009995';

function testCard(number: string) {
  return { number, expMonth: 12, expYear: FUTURE_YEAR, cvc: '123', holderName: 'ANA RIBEIRO' };
}

function makeCheckoutHarness(paymentMethods?: PaymentMethod[]) {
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
  const account = Account.create({ storeId: store.id, environment: Environment.TEST });
  const payments = new Map<string, Payment>();
  const outbox: OutboxEvent[] = [];
  const expirationQueue = { scheduleExpiration: vi.fn(), cancelExpiration: vi.fn() };

  // Como o banco: a sessao gravada so muda com save, e o claim so pega a
  // sessao OPEN, sem pagamento e no prazo.
  let stored = CheckoutSession.create({
    storeId: store.id,
    amount: 10000,
    description: 'Camiseta',
    checkoutToken: 'token',
    customerCollectionMode: CustomerCollectionMode.GUEST,
    paymentMethods,
    expiresAt: new Date(Date.now() + 60_000),
  }).toObject();
  const load = () =>
    CheckoutSession.create({
      ...stored,
      description: stored.description ?? undefined,
      paymentId: stored.paymentId ?? undefined,
      successUrl: stored.successUrl ?? undefined,
      cancelUrl: stored.cancelUrl ?? undefined,
      metadata: stored.metadata ?? undefined,
    });
  const repos = {
    checkoutSessionRepository: {
      claimOpenByToken: async (_token: string, now: Date) =>
        stored.status === 'OPEN' && !stored.paymentId && stored.expiresAt > now ? load() : null,
      findByToken: async () => load(),
      expireOpenByToken: async () => null,
      save: async (saved: CheckoutSession) => {
        stored = saved.toObject();
      },
    },
    paymentRepository: {
      externalIdExists: async () => false,
      save: async (payment: Payment) => void payments.set(payment.id, payment),
      saveItems: async () => {},
      update: async (payment: Payment) => void payments.set(payment.id, payment),
      findById: async (id: string) => payments.get(id) ?? null,
      findByPixChargeIdAndStoreId: async () => [],
    },
    pixChargeRepository: { save: async () => {} },
    customerRepository: {
      findByExternalId: async () => null,
      findByDocument: async () => null,
      save: async () => {},
      update: async () => {},
    },
    storeRepository: { findById: async () => store },
    accountRepository: {
      findByStoreIdAndEnvironmentForUpdate: async () => account,
      update: async () => {},
    },
    transactionRepository: { save: async () => {} },
    receiptRepository: { incrementCounter: async () => 1, save: async () => {} },
    outboxWriter: { save: async (event: OutboxEvent) => void outbox.push(event) },
  };
  // Rollback em throw, como o $transaction do Prisma.
  const unitOfWork = {
    execute: async (work: any) => {
      const sessionBefore = stored;
      const paymentsBefore = new Map(payments);
      const outboxBefore = outbox.length;
      try {
        return await work(repos);
      } catch (error) {
        stored = sessionBefore;
        payments.clear();
        paymentsBefore.forEach((payment, id) => payments.set(id, payment));
        outbox.length = outboxBefore;
        throw error;
      }
    },
  } as any;
  const createPayment = new CreatePaymentUseCase(
    unitOfWork,
    { generate: async () => ({ qrCodeBase64: 'qr', copyPaste: 'copia-e-cola', txId: 'tx' }) },
    expirationQueue,
    new FeePolicy(),
    'pix@hockpay.dev',
  );
  const fulfill = new FulfillCheckoutSessionUseCase(unitOfWork, createPayment);

  return {
    store,
    session: load,
    payments,
    outbox,
    account,
    expirationQueue,
    pay: (input: Partial<IFulfillCheckoutSessionInput> = {}) =>
      fulfill.execute({
        token: 'token',
        customer: { name: 'Ana Ribeiro' },
        environment: Environment.TEST,
        ...input,
      }),
  };
}

describe('cartao no checkout hospedado', () => {
  it('cobra a linha do metodo escolhido, com a condicao do momento do pagamento', async () => {
    const h = makeCheckoutHarness([PaymentMethod.PIX, PaymentMethod.CREDIT_CARD]);
    // A mesa muda a condicao entre a sessao e o pagamento.
    h.store.updateCommercialTerms({
      PIX: { feePercent: 1.19, feeFixed: 0, releaseDays: 2 },
      CREDIT_CARD: { feePercent: 3.99, feeFixed: 39, releaseDays: 30 },
    });

    const declined = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(INSUFFICIENT_FUNDS),
    });
    const pix = await h.pay({ paymentMethod: PaymentMethod.PIX });

    // R$ 100,00: 399 + 39 no cartao, 119 no Pix.
    const lineOf = (id: string) => {
      const { fee, netAmount, releaseDays } = h.payments.get(id)!;
      return { fee, netAmount, releaseDays };
    };
    expect(lineOf(declined.paymentId)).toEqual({ fee: 438, netAmount: 9562, releaseDays: 30 });
    expect(lineOf(pix.paymentId)).toEqual({ fee: 119, netAmount: 9881, releaseDays: 2 });
  });

  it('um cartao recusado grava a tentativa FAILED ligada a sessao, emite payment.failed e deixa a sessao aberta', async () => {
    const h = makeCheckoutHarness([PaymentMethod.PIX, PaymentMethod.CREDIT_CARD]);

    const result = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(INSUFFICIENT_FUNDS),
    });

    expect(result.sessionStatus).toBe('OPEN');
    expect(result.payment).toMatchObject({
      id: result.paymentId,
      status: PaymentStatus.FAILED,
      paymentMethod: 'CREDIT_CARD',
      declineReason: 'insufficient_funds',
      card: { brand: 'VISA', last4: '9995', expMonth: 12, expYear: FUTURE_YEAR },
    });
    expect(JSON.stringify(result)).not.toContain(INSUFFICIENT_FUNDS);

    const attempt = h.payments.get(result.paymentId)!;
    expect(attempt.status).toBe(PaymentStatus.FAILED);
    expect(attempt.failedReason).toBe('insufficient_funds');
    expect(attempt.checkoutSessionId).toBe(h.session().id);

    expect(h.outbox.map((event) => event.eventType)).toEqual(['payment.failed']);
    expect(h.outbox[0].payload).toMatchObject({ checkoutSessionId: h.session().id });

    expect(h.session().status).toBe('OPEN');
    expect(h.session().paymentId).toBeNull();
    expect(h.account.pending).toBe(0);
  });

  it('depois da Recusa, um cartao aprovado fecha a sessao, e o paymentId aponta o aprovado', async () => {
    const h = makeCheckoutHarness([PaymentMethod.PIX, PaymentMethod.CREDIT_CARD]);

    const declined = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(INSUFFICIENT_FUNDS),
    });
    const approved = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(APPROVED_VISA),
    });

    expect(approved.sessionStatus).toBe('COMPLETED');
    expect(approved.paymentId).not.toBe(declined.paymentId);
    expect(approved.payment).toMatchObject({
      status: PaymentStatus.CONFIRMED,
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '4242' },
    });
    // Sem QR nem cronometro: o cartao nasce decidido.
    expect(approved.payment?.declineReason).toBeUndefined();
    expect(approved.payment?.pixCharge).toBeUndefined();
    expect(approved.payment?.expiresAt).toBeUndefined();

    expect(h.session().status).toBe('COMPLETED');
    expect(h.session().paymentId).toBe(approved.paymentId);
    expect([...h.payments.values()].map((p) => [p.status, p.checkoutSessionId])).toEqual([
      [PaymentStatus.FAILED, h.session().id],
      [PaymentStatus.CONFIRMED, h.session().id],
    ]);
    expect(h.outbox.map((event) => event.eventType)).toEqual([
      'payment.failed',
      'payment.confirmed',
    ]);
    // Condicao comercial da loja: 1,5% + 15 centavos sobre 10.000.
    expect(h.account.pending).toBe(9835);
    expect(h.expirationQueue.scheduleExpiration).not.toHaveBeenCalled();
  });

  it('depois da Recusa, o comprador troca para Pix e o Pix gerado fecha a sessao', async () => {
    const h = makeCheckoutHarness([PaymentMethod.PIX, PaymentMethod.CREDIT_CARD]);

    await h.pay({ paymentMethod: PaymentMethod.CREDIT_CARD, card: testCard(INSUFFICIENT_FUNDS) });
    const pix = await h.pay({ paymentMethod: PaymentMethod.PIX });

    expect(pix.sessionStatus).toBe('COMPLETED');
    expect(pix.payment).toMatchObject({ status: PaymentStatus.PENDING, paymentMethod: 'PIX' });
    expect(pix.payment?.pixCharge?.pixCopyPaste).toBe('copia-e-cola');
    expect(pix.payment).not.toHaveProperty('card');
    expect(h.session().paymentId).toBe(pix.paymentId);
    expect(h.payments.get(pix.paymentId)?.checkoutSessionId).toBe(h.session().id);
    expect(h.expirationQueue.scheduleExpiration).toHaveBeenCalledTimes(1);
  });

  it('sessao fechada por cartao aprovado devolve o mesmo pagamento num segundo envio, sem autorizar de novo', async () => {
    const h = makeCheckoutHarness([PaymentMethod.CREDIT_CARD]);

    const first = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(APPROVED_VISA),
    });
    const again = await h.pay({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: testCard(APPROVED_VISA),
    });

    expect(again.paymentId).toBe(first.paymentId);
    expect(again.sessionStatus).toBe('COMPLETED');
    expect(again.payment).toMatchObject({ status: PaymentStatus.CONFIRMED });
    expect(h.payments.size).toBe(1);
    expect(h.outbox).toHaveLength(1);
  });

  it('sessao criada sem paymentMethods aceita so Pix: cartao volta 422 e nada e gravado', async () => {
    const h = makeCheckoutHarness();

    await expect(
      h.pay({ paymentMethod: PaymentMethod.CREDIT_CARD, card: testCard(APPROVED_VISA) }),
    ).rejects.toMatchObject({ code: 'PAYMENT_METHOD_NOT_ACCEPTED' });

    expect(h.payments.size).toBe(0);
    expect(h.outbox).toHaveLength(0);
    expect(h.session().status).toBe('OPEN');

    const pix = await h.pay();
    expect(pix.sessionStatus).toBe('COMPLETED');
    expect(pix.payment?.paymentMethod).toBe('PIX');
  });

  it('sessao so de cartao recusa o Pix com 422', async () => {
    const h = makeCheckoutHarness([PaymentMethod.CREDIT_CARD]);

    await expect(h.pay({ paymentMethod: PaymentMethod.PIX })).rejects.toMatchObject({
      code: 'PAYMENT_METHOD_NOT_ACCEPTED',
    });
    await expect(h.pay()).rejects.toMatchObject({ code: 'PAYMENT_METHOD_NOT_ACCEPTED' });
    expect(h.payments.size).toBe(0);
  });

  it('cartao mal formado ou fora do catalogo e erro de requisicao: sem tentativa gravada, sessao aberta', async () => {
    const h = makeCheckoutHarness([PaymentMethod.PIX, PaymentMethod.CREDIT_CARD]);

    await expect(
      h.pay({ paymentMethod: PaymentMethod.CREDIT_CARD, card: testCard('4242424242424241') }),
    ).rejects.toMatchObject({ code: 'INVALID_CARD' });
    await expect(
      h.pay({ paymentMethod: PaymentMethod.CREDIT_CARD, card: testCard('4111111111111111') }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_TEST_CARD' });

    expect(h.payments.size).toBe(0);
    expect(h.outbox).toHaveLength(0);
    expect(h.session().status).toBe('OPEN');
  });
});
