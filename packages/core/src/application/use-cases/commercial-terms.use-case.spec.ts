import { describe, expect, it, vi } from 'vitest';
import { UpdateCommercialTermsUseCase } from './update-commercial-terms.use-case';
import { CreatePaymentUseCase } from './create-payment.use-case';
import { FeePolicy } from '../services/fee-policy.service';
import { Store } from '../../domain/entities/store.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { Environment } from '../../domain/value-objects/environment.vo';
import { OPERATOR_AUDIT_ACTION } from '../../domain/entities/operator-audit-log.entity';
import { OperatorDecisionReasonRequiredError } from '../../domain/errors/operator-decision-reason-required.error';
import { InvalidCommercialTermsError } from '../../domain/errors/invalid-commercial-terms.error';
import { StoreNotFoundError } from '../../domain/errors/store-not-found.error';
import { PaymentMethod } from '../../domain/entities/payment.entity';
import { CommercialTerms } from '../../domain/value-objects/commercial-terms.vo';

const STANDARD: CommercialTerms = {
  PIX: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
  CREDIT_CARD: { feePercent: 1.5, feeFixed: 15, releaseDays: 30 },
};

const NEGOTIATED: CommercialTerms = {
  PIX: { feePercent: 0.99, feeFixed: 5, releaseDays: 1 },
  CREDIT_CARD: { feePercent: 2.9, feeFixed: 39, releaseDays: 14 },
};

function storeWithDefaults(): Store {
  return Store.reconstitute({
    id: 'store-1',
    merchantId: 'merchant-1',
    name: 'Ateliê Corvo',
    slug: 'atelie-corvo',
    isActive: true,
    liveStatus: StoreLiveStatus.APPROVED,
    commercialTerms: STANDARD,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
}

function makeHarness(store: Store | null) {
  const appended: any[] = [];
  const repos = {
    storeRepository: {
      findById: vi.fn(async () => store),
      findByIdForUpdate: vi.fn(async () => store),
      update: vi.fn(),
    },
    operatorAuditLogRepository: {
      append: vi.fn(async (log: unknown) => {
        appended.push(log);
      }),
    },
  };

  const unitOfWork = { execute: async (work: any) => work(repos) } as any;

  return { repos, appended, unitOfWork };
}

describe('UpdateCommercialTermsUseCase', () => {
  it('sets the condition and records the whole object on both sides of the trail', async () => {
    const store = storeWithDefaults();
    const { repos, appended, unitOfWork } = makeHarness(store);

    const result = await new UpdateCommercialTermsUseCase(unitOfWork).execute({
      operatorId: 'operator-1',
      storeId: 'store-1',
      commercialTerms: NEGOTIATED,
      reason: 'condicao negociada no plano anual',
      requestId: 'req-1',
    });

    expect(result.store.commercialTerms).toEqual(NEGOTIATED);
    expect(repos.storeRepository.update).toHaveBeenCalledTimes(1);

    // The line carries the whole condition, not just the lines that moved:
    // reading it should not require reconstructing the rest from older lines.
    expect(appended).toHaveLength(1);
    expect(appended[0].toObject().before).toEqual(STANDARD);
    expect(appended[0].toObject().after).toEqual(NEGOTIATED);
    expect(appended[0].toObject()).toMatchObject({
      operatorId: 'operator-1',
      action: OPERATOR_AUDIT_ACTION.STORE_COMMERCIAL_TERMS_CHANGED,
      targetType: 'store',
      targetId: 'store-1',
      reason: 'condicao negociada no plano anual',
      requestId: 'req-1',
    });
  });

  it('refuses a change with no reason, before opening a transaction', async () => {
    const store = storeWithDefaults();
    const { repos, unitOfWork } = makeHarness(store);

    await expect(
      new UpdateCommercialTermsUseCase(unitOfWork).execute({
        operatorId: 'operator-1',
        storeId: 'store-1',
        commercialTerms: NEGOTIATED,
        reason: '   ',
      }),
    ).rejects.toThrow(OperatorDecisionReasonRequiredError);

    // A direct HTTP client does not go through the DTO's screen, so the rule
    // has to hold here -- and nothing may have been written on the way out.
    expect(repos.storeRepository.update).not.toHaveBeenCalled();
    expect(store.commercialTerms()).toEqual(STANDARD);
  });

  it('refuses an out-of-range value and writes no trail line', async () => {
    const store = storeWithDefaults();
    const { repos, appended, unitOfWork } = makeHarness(store);

    await expect(
      new UpdateCommercialTermsUseCase(unitOfWork).execute({
        operatorId: 'operator-1',
        storeId: 'store-1',
        // A linha do Pix e valida: so a do cartao esta fora.
        commercialTerms: {
          ...NEGOTIATED,
          CREDIT_CARD: { ...STANDARD.CREDIT_CARD, feePercent: 150 },
        },
        reason: 'erro de digitacao',
      }),
    ).rejects.toThrow(InvalidCommercialTermsError);

    expect(repos.storeRepository.update).not.toHaveBeenCalled();
    expect(appended).toHaveLength(0);
  });

  it('refuses a store that does not exist', async () => {
    const { unitOfWork } = makeHarness(null);

    await expect(
      new UpdateCommercialTermsUseCase(unitOfWork).execute({
        operatorId: 'operator-1',
        storeId: 'nope',
        commercialTerms: NEGOTIATED,
        reason: 'qualquer',
      }),
    ).rejects.toThrow(StoreNotFoundError);
  });

  it('never changes the condition without a trail line', async () => {
    const store = storeWithDefaults();
    const { repos, appended, unitOfWork } = makeHarness(store);
    const useCase = new UpdateCommercialTermsUseCase(unitOfWork);

    await useCase.execute({
      operatorId: 'operator-1',
      storeId: 'store-1',
      commercialTerms: NEGOTIATED,
      reason: 'primeira',
    });
    await useCase.execute({
      operatorId: 'operator-1',
      storeId: 'store-1',
      commercialTerms: STANDARD,
      reason: 'segunda',
    });

    expect(repos.storeRepository.update).toHaveBeenCalledTimes(2);
    expect(appended).toHaveLength(2);
  });
});

describe('commercial terms are not retroactive', () => {
  /**
   * The property that matters most in this slice, and the one the parent PRD
   * states outright: changing a fee does not rewrite what was already charged.
   *
   * This wires the real FeePolicy and the real Store so the proof is the
   * production path, not a mock agreeing with itself.
   */
  function makeCharger(store: Store) {
    const saved: any[] = [];
    const repos = {
      paymentRepository: {
        externalIdExists: vi.fn().mockResolvedValue(false),
        save: vi.fn(async (payment: any) => {
          saved.push(payment);
        }),
      },
      pixChargeRepository: { save: vi.fn() },
      customerRepository: {
        findByExternalId: vi.fn(),
        findByDocument: vi.fn(),
        save: vi.fn(),
        update: vi.fn(),
      },
      storeRepository: { findById: vi.fn(async () => store) },
      outboxWriter: { save: vi.fn() },
    };

    const useCase = new CreatePaymentUseCase(
      { execute: vi.fn((work: any) => work(repos)) },
      {
        generate: vi.fn().mockResolvedValue({
          qrCodeBase64: 'qr',
          copyPaste: 'pix',
          txId: 'txid',
        }),
      },
      { scheduleExpiration: vi.fn() } as any,
      new FeePolicy(),
      'test@hockpay.com',
    );

    return { useCase, saved };
  }

  const DECLINED_CARD = {
    number: '4000000000009995',
    expMonth: 12,
    expYear: new Date().getUTCFullYear() + 3,
    cvc: '123',
    holderName: 'VISITANTE',
  };

  /** Pix fica PENDING; o cartao recusado nao mexe em saldo nem em recibo. */
  const CHARGES = [
    { method: PaymentMethod.PIX, input: { paymentMethod: PaymentMethod.PIX } },
    {
      method: PaymentMethod.CREDIT_CARD,
      input: {
        paymentMethod: PaymentMethod.CREDIT_CARD,
        card: DECLINED_CARD,
      },
    },
  ] as const;

  it.each(CHARGES)(
    'leaves a $method payment already charged untouched, and applies its new line forward',
    async ({ method, input }) => {
      const store = storeWithDefaults();
      const { useCase, saved } = makeCharger(store);
      const charge = async () => {
        await useCase.execute({
          storeId: 'store-1',
          amount: 10_000,
          customer: { name: 'Visitante', email: 'guest@example.com' },
          environment: Environment.TEST,
          ...input,
        });
        return saved.at(-1);
      };
      const lineOf = (payment: any) => [payment.fee, payment.netAmount, payment.releaseDays];

      const before = await charge();
      // 1.5% of 100.00 plus 15 cents.
      expect(lineOf(before)).toEqual([165, 9835, 30]);

      const { unitOfWork } = makeHarness(store);
      await new UpdateCommercialTermsUseCase(unitOfWork).execute({
        operatorId: 'operator-1',
        storeId: 'store-1',
        commercialTerms: NEGOTIATED,
        reason: 'condicao renegociada',
      });

      // 0.99% + 5 cents on Pix, 2.9% + 39 cents on the card. The change is
      // real, it just starts here, and each method pays its own line.
      const after = await charge();
      expect(lineOf(after)).toEqual(
        method === PaymentMethod.PIX ? [104, 9896, 1] : [329, 9671, 14],
      );
      // The stored payment is a snapshot. Nothing recomputes it.
      expect(lineOf(before)).toEqual([165, 9835, 30]);
    },
  );
});
