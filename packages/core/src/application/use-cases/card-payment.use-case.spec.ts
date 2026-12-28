import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreatePaymentUseCase, ICreatePaymentInput } from './create-payment.use-case';
import { Account } from '../../domain/entities/account.entity';
import { OutboxEvent } from '../../domain/entities/outbox-event.entity';
import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { PixCharge } from '../../domain/entities/pix-charge.entity';
import { Receipt } from '../../domain/entities/receipt.entity';
import { Store } from '../../domain/entities/store.entity';
import { Transaction, TransactionType } from '../../domain/entities/transaction.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { Environment } from '../../domain/value-objects/environment.vo';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { FeePolicy } from '../services/fee-policy.service';
import { ConfirmPaymentUseCase } from './confirm-payment.use-case';
import { ExpirePaymentUseCase } from './expire-payment.use-case';
import { FailPaymentUseCase } from './fail-payment.use-case';
import { ReleasePaymentUseCase } from './release-payment.use-case';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

/**
 * Cartao de credito pela API, pelo caso de uso de criar pagamento, com o
 * banco em memoria. O que se afirma e o que o integrador e o lojista veem: o
 * status e o motivo do pagamento, o cartao resumido, o saldo, o evento. Os
 * numeros sao os do catalogo publico de Cartoes de teste (RUNBOOK), escritos
 * aqui como literais.
 */

const FUTURE_YEAR = new Date().getUTCFullYear() + 3;
const CARD_NUMBER = '4242424242424242';
const CVC = '123';

function storeAt(liveStatus: StoreLiveStatus): Store {
  return Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Atelie Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus,
    commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 2 }),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

function makeHarness(liveStatus: StoreLiveStatus = StoreLiveStatus.APPROVED) {
  const store = storeAt(liveStatus);
  const accounts = new Map<Environment, Account>([
    [Environment.TEST, Account.create({ storeId: store.id, environment: Environment.TEST })],
    [Environment.LIVE, Account.create({ storeId: store.id, environment: Environment.LIVE })],
  ]);
  const payments = new Map<string, Payment>();
  const pixCharges: PixCharge[] = [];
  const transactions: Transaction[] = [];
  const receipts: Receipt[] = [];
  const outbox: OutboxEvent[] = [];

  const storeRepository = { findById: vi.fn(async () => store) };
  const isLiveEnabled = vi.spyOn(store, 'isLiveEnabled');

  const repos = {
    paymentRepository: {
      externalIdExists: async () => false,
      save: async (payment: Payment) => void payments.set(payment.id, payment),
      saveItems: async () => {},
      update: async (payment: Payment) => void payments.set(payment.id, payment),
      findByIdAndStoreIdForUpdate: async (id: string) => payments.get(id) ?? null,
      findByIdForUpdate: async (id: string) => payments.get(id) ?? null,
      findByPixChargeIdAndStoreId: async () => [],
    },
    pixChargeRepository: {
      save: async (charge: PixCharge) => void pixCharges.push(charge),
      findByIdAndStoreIdForUpdate: async (id: string) =>
        pixCharges.find((charge) => charge.id === id) ?? null,
      update: async () => {},
    },
    customerRepository: {
      findByExternalId: async () => null,
      findByDocument: async () => null,
      findById: async () => null,
      save: async () => {},
      update: async () => {},
    },
    storeRepository,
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
      save: async (receipt: Receipt) => void receipts.push(receipt),
    },
    outboxWriter: { save: async (event: OutboxEvent) => void outbox.push(event) },
    refundRepository: { findByPaymentId: async () => [] },
    paymentLinkRepository: {},
  };

  const unitOfWork = { execute: async (work: any) => work(repos) } as any;
  const expirationQueue = { scheduleExpiration: vi.fn(), cancelExpiration: vi.fn() };
  const qrCodeGenerator = {
    generate: vi.fn(async () => ({ qrCodeBase64: 'qr', copyPaste: 'copia-e-cola', txId: 'tx' })),
  };

  const createPayment = new CreatePaymentUseCase(
    unitOfWork,
    qrCodeGenerator,
    expirationQueue,
    new FeePolicy(),
    'pix@hockpay.dev',
  );

  const charge = (overrides: Partial<ICreatePaymentInput> = {}) =>
    createPayment.execute({
      storeId: store.id,
      amount: 10000,
      description: 'Camiseta',
      customer: { name: 'Ana Ribeiro', email: 'ana@example.com' },
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.CREDIT_CARD,
      card: {
        number: CARD_NUMBER,
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: CVC,
        holderName: 'ANA RIBEIRO',
      },
      ...overrides,
    });

  return {
    store,
    accounts,
    payments,
    pixCharges,
    transactions,
    receipts,
    outbox,
    expirationQueue,
    qrCodeGenerator,
    storeRepository,
    isLiveEnabled,
    unitOfWork,
    charge,
  };
}

/** Tudo o que o Hockpay gravou ou emitiu, numa string so, para procurar vazamento. */
function everythingWritten(h: ReturnType<typeof makeHarness>): string {
  return JSON.stringify({
    payments: [...h.payments.values()].map((payment) => payment.toObject()),
    outbox: h.outbox.map((event) => event.payload),
    receipts: h.receipts.map((receipt) => receipt.toObject()),
  });
}

describe('cartao de credito pela API', () => {
  it('aprova o Cartao de teste Visa: nasce CONFIRMED, credita o saldo a liberar, emite recibo e payment.confirmed', async () => {
    const h = makeHarness();

    const { payment } = await h.charge();

    expect(payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(payment.paidAt).toBeInstanceOf(Date);
    expect(payment.paymentMethod).toBe(PaymentMethod.CREDIT_CARD);
    expect(payment.card).toEqual({
      brand: 'VISA',
      last4: '4242',
      expMonth: 12,
      expYear: FUTURE_YEAR,
    });
    // Condicao comercial da loja: 1,5% + 15 centavos sobre 10.000.
    expect(payment.fee).toBe(165);
    expect(payment.netAmount).toBe(9835);
    expect(h.accounts.get(Environment.TEST)?.pending).toBe(9835);
    expect(h.accounts.get(Environment.LIVE)?.pending).toBe(0);
    expect(h.transactions.map((t) => t.type)).toEqual([TransactionType.PAYMENT_RECEIVED]);
    expect(h.receipts).toHaveLength(1);
    expect(h.receipts[0].paymentId).toBe(payment.id);
    expect(h.outbox.map((event) => event.eventType)).toEqual(['payment.confirmed']);
    expect(h.outbox[0].payload).toMatchObject({
      id: payment.id,
      status: PaymentStatus.CONFIRMED,
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '4242', expMonth: 12, expYear: FUTURE_YEAR },
    });
    expect(h.payments.get(payment.id)?.status).toBe(PaymentStatus.CONFIRMED);
  });

  it('aprova o Cartao de teste Mastercard com a Bandeira dele', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({
      card: {
        number: '5555555555554444',
        expMonth: '07',
        expYear: String(FUTURE_YEAR).slice(-2),
        cvc: '987',
        holderName: 'Ana Ribeiro',
      },
    });

    expect(payment.status).toBe(PaymentStatus.CONFIRMED);
    // Mes em texto e ano de 2 digitos chegam normalizados.
    expect(payment.card).toEqual({
      brand: 'MASTERCARD',
      last4: '4444',
      expMonth: 7,
      expYear: FUTURE_YEAR,
    });
  });

  it('o recibo do cartao aprovado traz o metodo, a Bandeira e o final, e nada mais do cartao', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({
      card: {
        number: '5555555555554444',
        expMonth: 7,
        expYear: FUTURE_YEAR,
        cvc: '987',
        holderName: 'Ana Ribeiro',
      },
    });

    expect(h.receipts).toHaveLength(1);
    const receipt = h.receipts[0].toObject();
    expect(receipt.paymentId).toBe(payment.id);
    expect(receipt.paymentMethod).toBe('CREDIT_CARD');
    expect(receipt.card).toEqual({ brand: 'MASTERCARD', last4: '4444' });
  });

  describe('o Cartao de teste que contesta', () => {
    const CONTESTED_CARD = {
      number: '4000000000000259',
      expMonth: 12,
      expYear: FUTURE_YEAR,
      cvc: CVC,
      holderName: 'ANA RIBEIRO',
    };

    it.each([Environment.TEST, Environment.LIVE])(
      'em %s aprova como os outros e marca a Disputa para 2 minutos depois da aprovacao',
      async (environment) => {
        const h = makeHarness();

        const { payment } = await h.charge({ environment, card: CONTESTED_CARD });

        expect(payment.status).toBe(PaymentStatus.CONFIRMED);
        expect(payment.card).toMatchObject({ brand: 'VISA', last4: '0259' });
        expect(h.accounts.get(environment)?.pending).toBe(9835);
        expect(h.outbox.map((event) => event.eventType)).toEqual(['payment.confirmed']);
        const stored = h.payments.get(payment.id)!;
        expect(stored.disputeScheduledAt!.getTime() - stored.paidAt!.getTime()).toBe(2 * 60_000);
      },
    );

    it('os outros cartoes aprovados nao tem marcador', async () => {
      const h = makeHarness();

      const visa = await h.charge();
      const mastercard = await h.charge({
        card: { ...CONTESTED_CARD, number: '5555555555554444' },
      });

      expect(h.payments.get(visa.payment.id)?.disputeScheduledAt).toBeUndefined();
      expect(h.payments.get(mastercard.payment.id)?.disputeScheduledAt).toBeUndefined();
    });

    it('vencido pela data, recusa com expired_card e nao marca nada', async () => {
      const h = makeHarness();

      const { payment } = await h.charge({
        card: { ...CONTESTED_CARD, expMonth: 1, expYear: 2020 },
      });

      expect(payment.status).toBe(PaymentStatus.FAILED);
      expect(h.payments.get(payment.id)?.disputeScheduledAt).toBeUndefined();
    });
  });

  it('nao cria cobranca Pix, nao tem expiracao e nao agenda expiracao', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({ expiresAt: new Date(Date.now() + 60_000) });

    expect(payment.pixChargeId).toBeUndefined();
    expect(payment.pixCharge).toBeUndefined();
    expect(payment.expiresAt).toBeUndefined();
    expect(h.pixCharges).toHaveLength(0);
    expect(h.qrCodeGenerator.generate).not.toHaveBeenCalled();
    expect(h.expirationQueue.scheduleExpiration).not.toHaveBeenCalled();
  });

  it('nunca grava nem emite o numero inteiro ou o CVV', async () => {
    const approved = makeHarness();
    await approved.charge();
    const declined = makeHarness();
    await declined.charge({
      card: {
        number: '4000000000009995',
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: '321',
        holderName: 'Ana Ribeiro',
      },
    });

    for (const [written, number, cvc] of [
      [everythingWritten(approved), CARD_NUMBER, CVC],
      [everythingWritten(declined), '4000000000009995', '321'],
    ]) {
      expect(written).not.toContain(number);
      expect(written).not.toContain(`"${cvc}"`);
      expect(written).not.toContain('holderName');
    }
  });

  it.each([
    ['4000000000009995', 'insufficient_funds'],
    ['4000000000009979', 'stolen_card'],
    ['4000000000000127', 'incorrect_cvc'],
    ['4000000000000069', 'expired_card'],
    ['4000000000000002', 'generic_decline'],
  ])(
    'recusa o Cartao de teste %s com %s: nasce FAILED, sem mexer em saldo, e emite payment.failed',
    async (number, reason) => {
      const h = makeHarness();

      const { payment } = await h.charge({
        card: { number, expMonth: 12, expYear: FUTURE_YEAR, cvc: CVC, holderName: 'Ana' },
      });

      expect(payment.status).toBe(PaymentStatus.FAILED);
      expect(payment.failedReason).toBe(reason);
      expect(payment.failedAt).toBeInstanceOf(Date);
      expect(payment.paidAt).toBeUndefined();
      expect(payment.card).toEqual({
        brand: 'VISA',
        last4: number.slice(-4),
        expMonth: 12,
        expYear: FUTURE_YEAR,
      });
      expect(h.payments.get(payment.id)?.status).toBe(PaymentStatus.FAILED);
      expect(h.accounts.get(Environment.TEST)?.pending).toBe(0);
      expect(h.accounts.get(Environment.TEST)?.available).toBe(0);
      expect(h.transactions).toHaveLength(0);
      expect(h.receipts).toHaveLength(0);
      expect(h.outbox.map((event) => event.eventType)).toEqual(['payment.failed']);
      expect(h.outbox[0].payload).toMatchObject({
        id: payment.id,
        status: PaymentStatus.FAILED,
        failedReason: reason,
        paymentMethod: 'CREDIT_CARD',
        card: { brand: 'VISA', last4: number.slice(-4) },
      });
    },
  );

  it('recusa com expired_card um cartao que aprovaria, quando a validade ja passou', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({
      card: { number: CARD_NUMBER, expMonth: 1, expYear: 2020, cvc: CVC, holderName: 'Ana' },
    });

    expect(payment.status).toBe(PaymentStatus.FAILED);
    expect(payment.failedReason).toBe('expired_card');
    expect(h.accounts.get(Environment.TEST)?.pending).toBe(0);
  });

  it('vale ate o fim do mes de validade', async () => {
    const h = makeHarness();
    const now = new Date();

    const { payment } = await h.charge({
      card: {
        number: CARD_NUMBER,
        expMonth: now.getUTCMonth() + 1,
        expYear: now.getUTCFullYear(),
        cvc: CVC,
        holderName: 'Ana',
      },
    });

    expect(payment.status).toBe(PaymentStatus.CONFIRMED);
  });

  it('a validade vencida vence o resultado do catalogo', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({
      card: { number: '4000000000009995', expMonth: 1, expYear: 2020, cvc: CVC, holderName: 'A' },
    });

    expect(payment.failedReason).toBe('expired_card');
  });

  describe('erros de requisicao: 422, sem pagamento', () => {
    const valid = {
      number: CARD_NUMBER,
      expMonth: 12,
      expYear: FUTURE_YEAR,
      cvc: CVC,
      holderName: 'Ana',
    };

    it.each([
      ['sem o objeto card', undefined],
      ['numero que falha no Luhn', { ...valid, number: '4242424242424241' }],
      ['numero com letras', { ...valid, number: '4242abcd42424242' }],
      ['sem numero', { ...valid, number: undefined }],
      ['mes 13', { ...valid, expMonth: 13 }],
      ['mes 0', { ...valid, expMonth: 0 }],
      ['ano de 3 digitos', { ...valid, expYear: 203 }],
      ['sem ano', { ...valid, expYear: undefined }],
      ['CVV de 2 digitos', { ...valid, cvc: '12' }],
      ['CVV de 4 digitos', { ...valid, cvc: '1234' }],
      ['CVV numerico', { ...valid, cvc: 123 }],
      ['titular vazio', { ...valid, holderName: '   ' }],
      ['sem titular', { ...valid, holderName: undefined }],
      // O DTO deixa o cartao passar cru, entao o forbidNonWhitelisted nao
      // alcanca dentro dele: quem recusa campo estranho e o dominio.
      ['campo que o cartao nao tem (cvv)', { ...valid, cvv: '123' }],
    ])('%s e INVALID_CARD', async (_label, card) => {
      const h = makeHarness();

      await expect(h.charge({ card })).rejects.toMatchObject({ code: 'INVALID_CARD' });

      expect(h.payments.size).toBe(0);
      expect(h.outbox).toHaveLength(0);
    });

    it('numero valido fora do catalogo e UNKNOWN_TEST_CARD, sem repetir o numero', async () => {
      const h = makeHarness();

      const error = await h
        .charge({ card: { ...valid, number: '4111111111111111' } })
        .catch((caught) => caught);

      expect(error).toMatchObject({ code: 'UNKNOWN_TEST_CARD' });
      expect(error.message).not.toContain('4111111111111111');
      expect(h.payments.size).toBe(0);
      expect(h.outbox).toHaveLength(0);
    });

    it('o formato vem antes do catalogo, e o catalogo antes da validade', async () => {
      const h = makeHarness();

      // Fora do catalogo e com mes invalido: o formato fala primeiro.
      await expect(
        h.charge({ card: { ...valid, number: '4111111111111111', expMonth: 13 } }),
      ).rejects.toMatchObject({ code: 'INVALID_CARD' });
      // Fora do catalogo e vencido: e erro de requisicao, nao Recusa.
      await expect(
        h.charge({ card: { ...valid, number: '4111111111111111', expYear: 2020 } }),
      ).rejects.toMatchObject({ code: 'UNKNOWN_TEST_CARD' });
      expect(h.payments.size).toBe(0);
    });

    it('o campo estranho e recusado sem repetir o nome nem o valor dele', async () => {
      const h = makeHarness();

      // O nome do campo tambem vem do integrador, e pode ser um numero.
      const card = { ...valid, '5555555555554444': '987' };
      const error = await h.charge({ card }).catch((caught) => caught);

      expect(error).toMatchObject({ code: 'INVALID_CARD' });
      expect(error.message).not.toContain('5555555555554444');
      expect(error.message).not.toContain('987');
      expect(h.payments.size).toBe(0);
    });

    it('o erro de formato nunca repete o numero nem o CVV', async () => {
      const h = makeHarness();

      const error = await h.charge({ card: { ...valid, cvc: '12' } }).catch((caught) => caught);

      expect(error.message).not.toContain(CARD_NUMBER);
      expect(error.message).not.toContain('12.');
    });
  });

  it.each([PaymentMethod.BOLETO, PaymentMethod.DEBIT_CARD])(
    'continua recusando %s com UNSUPPORTED_PAYMENT_METHOD',
    async (method) => {
      const h = makeHarness();

      await expect(h.charge({ paymentMethod: method })).rejects.toMatchObject({
        code: 'UNSUPPORTED_PAYMENT_METHOD',
      });
      expect(h.payments.size).toBe(0);
    },
  );

  describe('LIVE', () => {
    it('cobra com os mesmos Cartoes de teste numa loja aprovada, no ledger LIVE', async () => {
      const h = makeHarness(StoreLiveStatus.APPROVED);

      const { payment } = await h.charge({ environment: Environment.LIVE });

      expect(payment.environment).toBe(Environment.LIVE);
      expect(payment.status).toBe(PaymentStatus.CONFIRMED);
      expect(h.accounts.get(Environment.LIVE)?.pending).toBe(9835);
      expect(h.accounts.get(Environment.TEST)?.pending).toBe(0);
    });

    it.each([
      StoreLiveStatus.NOT_REQUESTED,
      StoreLiveStatus.PENDING,
      StoreLiveStatus.REJECTED,
      StoreLiveStatus.SUSPENDED,
    ])('recebe a recusa de LIVE de sempre com liveStatus %s, sem criar nada', async (status) => {
      const h = makeHarness(status);

      await expect(h.charge({ environment: Environment.LIVE })).rejects.toMatchObject({
        code: 'STORE_LIVE_NOT_ENABLED',
      });
      expect(h.payments.size).toBe(0);
      expect(h.accounts.get(Environment.LIVE)?.pending).toBe(0);
    });

    it.each([
      ['malformado', { number: '4242424242424241' }],
      ['fora do catalogo', { number: '4111111111111111' }],
    ])(
      'a recusa de LIVE vem antes do cartao: loja nao aprovada com cartao %s recebe STORE_LIVE_NOT_ENABLED',
      async (_label, card) => {
        const h = makeHarness(StoreLiveStatus.PENDING);

        await expect(
          h.charge({
            environment: Environment.LIVE,
            card: { expMonth: 12, expYear: FUTURE_YEAR, cvc: CVC, holderName: 'Ana', ...card },
          }),
        ).rejects.toMatchObject({ code: 'STORE_LIVE_NOT_ENABLED' });
        expect(h.payments.size).toBe(0);
      },
    );

    it('em TEST nunca consulta a habilitacao da loja', async () => {
      const h = makeHarness(StoreLiveStatus.SUSPENDED);

      const { payment } = await h.charge({ environment: Environment.TEST });

      expect(payment.status).toBe(PaymentStatus.CONFIRMED);
      expect(h.isLiveEnabled).not.toHaveBeenCalled();
    });
  });

  describe('simulacao', () => {
    const simulate = (h: ReturnType<typeof makeHarness>) => ({
      confirm: (paymentId: string) =>
        new ConfirmPaymentUseCase(h.unitOfWork).execute({
          storeId: h.store.id,
          paymentId,
          callerEnvironment: Environment.TEST,
        }),
      fail: (paymentId: string) =>
        new FailPaymentUseCase(h.unitOfWork, h.expirationQueue).execute({
          storeId: h.store.id,
          paymentId,
          callerEnvironment: Environment.TEST,
        }),
      expire: (paymentId: string) =>
        new ExpirePaymentUseCase(h.unitOfWork, h.expirationQueue).execute({
          storeId: h.store.id,
          paymentId,
          callerEnvironment: Environment.TEST,
          strictPending: true,
        }),
      release: (paymentId: string) =>
        new ReleasePaymentUseCase(h.unitOfWork).execute({
          storeId: h.store.id,
          paymentId,
          callerEnvironment: Environment.TEST,
        }),
    });

    it.each(['confirm', 'fail', 'expire'] as const)(
      '%s de um cartao aprovado e CARD_PAYMENT_ALREADY_DECIDED, sem mudar nada',
      async (action) => {
        const h = makeHarness();
        const { payment } = await h.charge();
        const eventsBefore = h.outbox.length;

        await expect(simulate(h)[action](payment.id)).rejects.toMatchObject({
          code: 'CARD_PAYMENT_ALREADY_DECIDED',
        });

        expect(h.payments.get(payment.id)?.status).toBe(PaymentStatus.CONFIRMED);
        expect(h.accounts.get(Environment.TEST)?.pending).toBe(9835);
        expect(h.outbox).toHaveLength(eventsBefore);
      },
    );

    it.each(['confirm', 'fail', 'expire'] as const)(
      '%s de um cartao recusado tambem e CARD_PAYMENT_ALREADY_DECIDED',
      async (action) => {
        const h = makeHarness();
        const { payment } = await h.charge({
          card: {
            number: '4000000000000002',
            expMonth: 12,
            expYear: FUTURE_YEAR,
            cvc: CVC,
            holderName: 'Ana',
          },
        });

        await expect(simulate(h)[action](payment.id)).rejects.toMatchObject({
          code: 'CARD_PAYMENT_ALREADY_DECIDED',
        });
        expect(h.payments.get(payment.id)?.failedReason).toBe('generic_decline');
      },
    );

    it('release libera o cartao aprovado como libera o Pix', async () => {
      const h = makeHarness();
      const { payment } = await h.charge();

      const released = await simulate(h).release(payment.id);

      expect(released.payment.status).toBe(PaymentStatus.RELEASED);
      expect(h.accounts.get(Environment.TEST)?.pending).toBe(0);
      expect(h.accounts.get(Environment.TEST)?.available).toBe(9835);
      expect(h.outbox.map((event) => event.eventType)).toEqual([
        'payment.confirmed',
        'payment.released',
      ]);
    });
  });
});

describe('data prevista da Liberacao', () => {
  // Segunda 28/12, 10:00 em Brasilia; a loja libera em 2 dias.
  const EXPECTED = new Date('2026-12-30T03:00:00.000Z');

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-28T13:00:00.000Z'), toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const shorten = (store: Store, releaseDays: number) =>
    store.updateCommercialTerms(sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays }));

  it('o cartao aprovado ja nasce com ela, na resposta, no banco e no evento', async () => {
    const h = makeHarness();

    const { payment } = await h.charge();

    expect(payment.expectedReleaseAt).toEqual(EXPECTED);
    expect(h.payments.get(payment.id)?.expectedReleaseAt).toEqual(EXPECTED);
    expect(h.outbox[0].payload).toMatchObject({ expectedReleaseAt: EXPECTED });
    // O prazo e interno: nem a resposta nem o evento o levam.
    expect(payment).not.toHaveProperty('releaseDays');
    expect(h.outbox[0].payload).not.toHaveProperty('releaseDays');
  });

  it('o cartao recusado grava o prazo e nao ganha data', async () => {
    const h = makeHarness();

    const { payment } = await h.charge({
      card: {
        number: '4000000000009995',
        expMonth: 12,
        expYear: FUTURE_YEAR,
        cvc: CVC,
        holderName: 'ANA RIBEIRO',
      },
    });

    expect(payment.status).toBe(PaymentStatus.FAILED);
    expect(payment.expectedReleaseAt).toBeUndefined();
    expect(h.payments.get(payment.id)?.releaseDays).toBe(2);
  });

  it('o Pix so a ganha na confirmacao, contada dela e com o prazo com que nasceu', async () => {
    const h = makeHarness();
    const { payment } = await h.charge({ paymentMethod: PaymentMethod.PIX, card: undefined });
    expect(payment.expectedReleaseAt).toBeUndefined();
    expect(h.outbox[0].payload.expectedReleaseAt).toBeUndefined();

    // A mesa encurta o prazo com o Pix ainda PENDING.
    shorten(h.store, 0);
    const confirmed = await new ConfirmPaymentUseCase(h.unitOfWork).execute({
      storeId: h.store.id,
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });

    expect(confirmed.payment.expectedReleaseAt).toEqual(EXPECTED);
    expect(h.outbox.at(-1)).toMatchObject({
      eventType: 'payment.confirmed',
      payload: { expectedReleaseAt: EXPECTED },
    });
  });

  it('a mudanca do prazo so alcanca o pagamento seguinte', async () => {
    const h = makeHarness();
    const { payment: before } = await h.charge();

    shorten(h.store, 0);
    const { payment: after } = await h.charge();

    expect(h.payments.get(before.id)?.expectedReleaseAt).toEqual(EXPECTED);
    expect(after.expectedReleaseAt).toEqual(after.paidAt);
  });

  it('a simulacao release libera na hora, sem olhar nem mexer na data', async () => {
    const h = makeHarness();
    const { payment } = await h.charge();

    const released = await new ReleasePaymentUseCase(h.unitOfWork).execute({
      storeId: h.store.id,
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });

    expect(released.payment.status).toBe(PaymentStatus.RELEASED);
    expect(released.payment.releasedAt).toEqual(new Date('2026-12-28T13:00:00.000Z'));
    expect(released.payment.expectedReleaseAt).toEqual(EXPECTED);
  });
});
