import { describe, expect, it, vi } from 'vitest';
import { Customer } from '../../domain/entities/customer.entity';
import { Document } from '../../domain/value-objects/document.vo';
import { Payment } from '../../domain/entities/payment.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { PaymentMethod } from '../../domain/entities/payment.entity';
import { GetCustomerHistoryPaymentUseCase } from './get-customer-history-payment.use-case';
import { PaymentNotFoundError } from '../../domain/errors/payment-not-found.error';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { PixCharge, PixChargeStatus } from '../../domain/entities/pix-charge.entity';

describe('GetCustomerHistoryPaymentUseCase', () => {
  it('returns a payment when it belongs to the resolved customer', async () => {
    const customer = Customer.create({
      storeId: 'store-1',
      externalId: 'cust_123',
      document: new Document('52998224725'),
    });

    const payment = Payment.create({
      storeId: 'store-1',
      customerId: customer.id,
      amount: 1000,
      fee: 10,
      netAmount: 990,
      releaseDays: 30,
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.PIX,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const useCase = new GetCustomerHistoryPaymentUseCase(
      {
        findByExternalId: vi.fn().mockResolvedValue(customer),
      } as any,
      {
        findByIdAndStoreId: vi.fn().mockResolvedValue(payment),
        update: vi.fn(),
      } as any,
      { execute: vi.fn() },
    );

    const result = await useCase.execute({
      storeId: 'store-1',
      customerExternalId: 'cust_123',
      paymentId: 'payment-1',
      environment: Environment.TEST,
    });

    expect(result.payment.id).toBe(payment.id);
  });

  it('returns not found when the payment belongs to another customer', async () => {
    const customer = Customer.create({
      storeId: 'store-1',
      externalId: 'cust_123',
      document: new Document('52998224725'),
    });

    const payment = Payment.create({
      storeId: 'store-1',
      customerId: 'other-customer',
      amount: 1000,
      fee: 10,
      netAmount: 990,
      releaseDays: 30,
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.PIX,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const useCase = new GetCustomerHistoryPaymentUseCase(
      {
        findByExternalId: vi.fn().mockResolvedValue(customer),
      } as any,
      {
        findByIdAndStoreId: vi.fn().mockResolvedValue(payment),
        update: vi.fn(),
      } as any,
      { execute: vi.fn() },
    );

    await expect(
      useCase.execute({
        storeId: 'store-1',
        customerExternalId: 'cust_123',
        paymentId: 'payment-1',
        environment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PaymentNotFoundError);
  });

  it('hides a LIVE payment when the request environment is TEST', async () => {
    const customer = Customer.create({
      storeId: 'store-1',
      externalId: 'cust_123',
      document: new Document('52998224725'),
    });

    const payment = Payment.create({
      storeId: 'store-1',
      customerId: customer.id,
      amount: 1000,
      fee: 10,
      netAmount: 990,
      releaseDays: 30,
      environment: Environment.LIVE,
      paymentMethod: PaymentMethod.PIX,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const useCase = new GetCustomerHistoryPaymentUseCase(
      {
        findByExternalId: vi.fn().mockResolvedValue(customer),
      } as any,
      {
        findByIdAndStoreId: vi.fn().mockResolvedValue(payment),
        update: vi.fn(),
      } as any,
      { execute: vi.fn() },
    );

    await expect(
      useCase.execute({
        storeId: 'store-1',
        customerExternalId: 'cust_123',
        paymentId: payment.id,
        environment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PaymentNotFoundError);
  });
});

describe('GetCustomerHistoryPaymentUseCase expiration', () => {
  const linkId = 'link-1';

  function makeCustomer() {
    return Customer.create({
      storeId: 'store-1',
      externalId: 'cust_123',
      document: new Document('52998224725'),
    });
  }

  function makeOpenPixCharge() {
    return PixCharge.create({
      storeId: 'store-1',
      amount: 1000,
      pixQrCode: 'qr',
      pixCopyPaste: 'copy',
      pixTxId: 'tx-1',
      expiresAt: new Date(Date.now() - 60_000),
    });
  }

  function makeOverduePayment(customerId: string, pixCharge: PixCharge) {
    return Payment.create({
      storeId: 'store-1',
      customerId,
      pixChargeId: pixCharge.id,
      pixCharge: pixCharge.toObject(),
      amount: 1000,
      fee: 10,
      netAmount: 990,
      releaseDays: 30,
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.PIX,
      expiresAt: new Date(Date.now() - 60_000),
      metadata: { paymentLinkId: linkId, origin: 'payment_link' },
    });
  }

  /**
   * `unlocked` e o que a leitura sem trava enxerga; `locked` e o que a mesma
   * linha tem quando a transacao a trava. Iguais no caso comum, diferentes
   * quando um confirm comitou no meio.
   */
  function makeUseCase(
    customer: Customer,
    unlocked: Payment,
    locked: Payment,
    pixCharge: PixCharge,
  ) {
    const repos = {
      paymentRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(locked),
        findByPixChargeIdAndStoreId: vi.fn().mockResolvedValue([locked]),
        update: vi.fn(),
      },
      pixChargeRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
        update: vi.fn(),
      },
      outboxWriter: { save: vi.fn() },
      paymentLinkRepository: {
        findListItemByIdAndStoreId: vi.fn().mockResolvedValue({
          id: linkId,
          storeId: 'store-1',
          status: 'EXPIRED',
          amount: 1000,
          currency: 'BRL',
          environment: Environment.TEST,
          title: null,
          description: null,
          internalReference: null,
          checkoutUrl: `http://localhost:3333/pay/${linkId}`,
          pixChargeId: pixCharge.id,
          publicToken: linkId,
          items: [],
          paymentId: null,
          lastPaymentId: unlocked.id,
          failedPaymentCount: 0,
          expiresAt: null,
          openedAt: null,
          cancelledAt: null,
          createdAt: new Date('2026-05-15T12:00:00.000Z'),
          updatedAt: new Date('2026-05-15T12:00:00.000Z'),
        }),
      },
    };
    const paymentRepository = {
      findByIdAndStoreId: vi.fn().mockResolvedValue(unlocked),
      update: vi.fn(),
    };
    const unitOfWork = { execute: vi.fn(async (work: any) => work(repos)) };
    const useCase = new GetCustomerHistoryPaymentUseCase(
      { findByExternalId: vi.fn().mockResolvedValue(customer) } as any,
      paymentRepository as any,
      unitOfWork,
    );
    return { useCase, repos, paymentRepository, unitOfWork };
  }

  const input = (paymentId: string) => ({
    storeId: 'store-1',
    customerExternalId: 'cust_123',
    paymentId,
    environment: Environment.TEST,
    requestId: 'req-1',
  });

  it('expires an overdue PENDING payment the way the expiration job does', async () => {
    const customer = makeCustomer();
    const pixCharge = makeOpenPixCharge();
    const payment = makeOverduePayment(customer.id, pixCharge);
    const { useCase, repos, paymentRepository } = makeUseCase(
      customer,
      payment,
      payment,
      pixCharge,
    );

    const result = await useCase.execute(input(payment.id));

    expect(result.payment.status).toBe(PaymentStatus.EXPIRED);
    expect(result.payment.pixCharge?.status).toBe(PixChargeStatus.EXPIRED);
    // Nada grava fora da transacao com trava.
    expect(paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.paymentRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      payment.id,
      'store-1',
    );
    expect(repos.paymentRepository.update).toHaveBeenCalledTimes(1);
    expect(repos.pixChargeRepository.update).toHaveBeenCalledWith(pixCharge);

    const events = repos.outboxWriter.save.mock.calls.map(([event]) => event);
    expect(events.map((event) => event.eventType)).toEqual([
      'payment.expired',
      'payment_link.expired',
    ]);
    // O evento leva o requestId da leitura que o disparou, como GET /payments/:id.
    expect(events.map((event) => event.requestId)).toEqual(['req-1', 'req-1']);
    expect(events[0].payload).toMatchObject({
      id: payment.id,
      status: PaymentStatus.EXPIRED,
      pixCharge: { id: pixCharge.id, status: PixChargeStatus.EXPIRED },
      attemptNumber: 1,
      attemptCount: 1,
      isLatestAttempt: true,
    });
  });

  it('does not overwrite a confirm that committed after the unlocked read', async () => {
    const customer = makeCustomer();
    const pixCharge = makeOpenPixCharge();
    const stale = makeOverduePayment(customer.id, pixCharge);
    // A mesma linha, como o confirm a deixou: CONFIRMED, ledger ja creditado.
    const confirmed = Payment.reconstitute({
      ...stale.toObject(),
      status: PaymentStatus.CONFIRMED,
      paidAt: new Date(),
    });
    const { useCase, repos, paymentRepository } = makeUseCase(
      customer,
      stale,
      confirmed,
      pixCharge,
    );

    const result = await useCase.execute(input(stale.id));

    expect(result.payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.pixChargeRepository.update).not.toHaveBeenCalled();
    expect(repos.outboxWriter.save).not.toHaveBeenCalled();
  });

  it('reads a payment that is not overdue without opening a transaction', async () => {
    const customer = makeCustomer();
    const pixCharge = makeOpenPixCharge();
    const payment = Payment.create({
      storeId: 'store-1',
      customerId: customer.id,
      amount: 1000,
      fee: 10,
      netAmount: 990,
      releaseDays: 30,
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.PIX,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const { useCase, unitOfWork } = makeUseCase(customer, payment, payment, pixCharge);

    const result = await useCase.execute(input(payment.id));

    expect(result.payment.status).toBe(PaymentStatus.PENDING);
    expect(unitOfWork.execute).not.toHaveBeenCalled();
  });
});
