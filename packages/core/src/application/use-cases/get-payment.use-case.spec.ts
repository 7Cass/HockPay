import { afterEach, describe, expect, it, vi } from 'vitest';
import { GetPaymentUseCase } from './get-payment.use-case';
import { ExpirePaymentUseCase } from './expire-payment.use-case';
import { Payment } from '../../domain/entities/payment.entity';
import { PixCharge, PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { Environment } from '../../domain/value-objects/environment.vo';

describe('GetPaymentUseCase', () => {
  const linkId = 'link-1';

  afterEach(() => {
    vi.useRealTimers();
  });

  function makePayment(expiresAt: Date): Payment {
    return Payment.create({
      storeId: 'store-1',
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt,
      environment: Environment.TEST,
    });
  }

  function makeOpenPixCharge(): PixCharge {
    return PixCharge.create({
      storeId: 'store-1',
      amount: 7990,
      pixQrCode: 'qr',
      pixCopyPaste: 'copy',
      pixTxId: 'tx-1',
      expiresAt: new Date(Date.now() - 60_000),
    });
  }

  /** Tentativa vencida de um Payment Link, com a cobranca ainda aberta. */
  function makeOverdueLinkAttempt(pixCharge: PixCharge): Payment {
    return Payment.create({
      storeId: 'store-1',
      pixChargeId: pixCharge.id,
      pixCharge: pixCharge.toObject(),
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() - 60_000),
      environment: Environment.TEST,
      metadata: { paymentLinkId: linkId, origin: 'payment_link' },
    });
  }

  function clonePayment(payment: Payment): Payment {
    return Payment.reconstitute(payment.toObject());
  }

  function clonePixCharge(pixCharge: PixCharge): PixCharge {
    return PixCharge.reconstitute({ ...pixCharge.toObject() });
  }

  function makeLinkListItem(pixChargeId: string) {
    return {
      id: linkId,
      storeId: 'store-1',
      status: 'EXPIRED' as const,
      amount: 7990,
      currency: 'BRL',
      environment: Environment.TEST,
      title: null,
      description: null,
      internalReference: null,
      checkoutUrl: `http://localhost:3333/pay/${linkId}`,
      pixChargeId,
      publicToken: linkId,
      items: [],
      paymentId: null,
      lastPaymentId: null,
      failedPaymentCount: 0,
      expiresAt: null,
      openedAt: null,
      cancelledAt: null,
      createdAt: new Date('2026-05-15T12:00:00.000Z'),
      updatedAt: new Date('2026-05-15T12:00:00.000Z'),
    };
  }

  /**
   * `unlocked` e o que a leitura sem trava enxerga; `locked`, o que a mesma
   * linha tem quando a transacao a trava. Diferem quando um confirm comitou no
   * meio.
   */
  function makeRepos(locked: Payment | null, pixCharge: PixCharge | null = null) {
    return {
      paymentRepository: {
        findByIdAndStoreId: vi.fn().mockResolvedValue(locked),
        findByIdForUpdate: vi.fn().mockResolvedValue(locked),
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(locked),
        findByPixChargeIdAndStoreId: vi.fn().mockResolvedValue(locked ? [locked] : []),
        update: vi.fn(),
      },
      pixChargeRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
        update: vi.fn(),
      },
      outboxWriter: {
        save: vi.fn(),
      },
      paymentLinkRepository: {
        findListItemByIdAndStoreId: vi
          .fn()
          .mockResolvedValue(pixCharge ? makeLinkListItem(pixCharge.id) : null),
      },
    };
  }

  function makeUseCase(
    unlocked: Payment | null,
    locked: Payment | null = unlocked,
    pixCharge: PixCharge | null = null,
  ) {
    const repos = makeRepos(locked, pixCharge);
    const paymentRepository = {
      findByIdAndStoreId: vi.fn().mockResolvedValue(unlocked),
      update: vi.fn(),
    };
    const unitOfWork = {
      execute: vi.fn(async (work: any) => work(repos)),
    };

    return {
      repos,
      paymentRepository,
      unitOfWork,
      useCase: new GetPaymentUseCase(paymentRepository as any, unitOfWork),
    };
  }

  it('throws PaymentNotFoundError when payment does not exist', async () => {
    const { useCase } = makeUseCase(null);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: 'payment-1',
        environment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PaymentNotFoundError);
  });

  it('reads a pending payment that is not overdue without a transaction or writes', async () => {
    const payment = makePayment(new Date(Date.now() + 60_000));
    const { useCase, repos, unitOfWork } = makeUseCase(payment);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      environment: Environment.TEST,
    });

    expect(result.payment.status).toBe(PaymentStatus.PENDING);
    expect(unitOfWork.execute).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.outboxWriter.save).not.toHaveBeenCalled();
  });

  it('expires an overdue attempt under lock with the PixCharge, attempt context and link event', async () => {
    const pixCharge = makeOpenPixCharge();
    const payment = makeOverdueLinkAttempt(pixCharge);
    const { useCase, repos, paymentRepository } = makeUseCase(payment, payment, pixCharge);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      environment: Environment.TEST,
      requestId: 'req-1',
    });

    expect(result.payment.status).toBe(PaymentStatus.EXPIRED);
    expect(result.payment.pixCharge?.status).toBe(PixChargeStatus.EXPIRED);
    expect(paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.paymentRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      payment.id,
      'store-1',
    );
    expect(repos.pixChargeRepository.update).toHaveBeenCalledWith(pixCharge);

    const events = repos.outboxWriter.save.mock.calls.map(([event]) => event);
    expect(events.map((event) => event.eventType)).toEqual([
      'payment.expired',
      'payment_link.expired',
    ]);
    expect(events[0].requestId).toBe('req-1');
    expect(events[0].payload).toMatchObject({
      id: payment.id,
      status: PaymentStatus.EXPIRED,
      pixCharge: { id: pixCharge.id, status: PixChargeStatus.EXPIRED },
      attemptNumber: 1,
      attemptCount: 1,
      isLatestAttempt: true,
    });
  });

  it('writes the same events as the expiration job for the same overdue attempt', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));
    const pixCharge = makeOpenPixCharge();
    const payment = makeOverdueLinkAttempt(pixCharge);

    const viaRead = makeUseCase(
      clonePayment(payment),
      clonePayment(payment),
      clonePixCharge(pixCharge),
    );
    await viaRead.useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      environment: Environment.TEST,
      requestId: 'req-1',
    });

    const jobRepos = makeRepos(clonePayment(payment), clonePixCharge(pixCharge));
    const job = new ExpirePaymentUseCase(
      { execute: vi.fn(async (work: any) => work(jobRepos)) },
      { scheduleExpiration: vi.fn(), cancelExpiration: vi.fn() },
    );
    await job.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      requestId: 'req-1',
      systemInitiated: true,
    });

    const written = (repos: ReturnType<typeof makeRepos>) =>
      repos.outboxWriter.save.mock.calls.map(([event]) => ({
        eventType: event.eventType,
        requestId: event.requestId,
        payload: event.payload,
      }));
    expect(written(viaRead.repos)).toEqual(written(jobRepos));
  });

  it('does not overwrite a confirm that committed after the unlocked read', async () => {
    const pixCharge = makeOpenPixCharge();
    const stale = makeOverdueLinkAttempt(pixCharge);
    // A mesma linha como o confirm a deixou: CONFIRMED, ledger ja creditado.
    const confirmed = Payment.reconstitute({
      ...stale.toObject(),
      status: PaymentStatus.CONFIRMED,
      paidAt: new Date(),
    });
    const { useCase, repos, paymentRepository } = makeUseCase(stale, confirmed, pixCharge);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: stale.id,
      environment: Environment.TEST,
    });

    expect(result.payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.pixChargeRepository.update).not.toHaveBeenCalled();
    expect(repos.outboxWriter.save).not.toHaveBeenCalled();
  });

  it('returns a terminal payment without a transaction or outbox event', async () => {
    const payment = makePayment(new Date(Date.now() - 60_000));
    payment.expire();
    const { useCase, repos, unitOfWork } = makeUseCase(payment);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      environment: Environment.TEST,
    });

    expect(result.payment.status).toBe(PaymentStatus.EXPIRED);
    expect(unitOfWork.execute).not.toHaveBeenCalled();
    expect(repos.outboxWriter.save).not.toHaveBeenCalled();
  });

  it('hides a LIVE payment from a TEST caller', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() - 60_000),
      environment: Environment.LIVE,
    });
    const { useCase, unitOfWork } = makeUseCase(payment);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: payment.id,
        environment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PaymentNotFoundError);
    // Vencido, mas de outro ambiente: nem trava, nem expira.
    expect(unitOfWork.execute).not.toHaveBeenCalled();
  });
});
