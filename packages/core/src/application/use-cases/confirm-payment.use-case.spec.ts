import { describe, expect, it, vi } from 'vitest';
import { ConfirmPaymentUseCase } from './confirm-payment.use-case';
import { Payment } from '../../domain/entities/payment.entity';
import { PixCharge, PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { Customer } from '../../domain/entities/customer.entity';
import { Document } from '../../domain/value-objects/document.vo';
import { PixChargeNotOpenError } from '../../domain/errors/pix-charge-not-open.error';
import { PaymentExpiredError } from '../../domain/errors/payment-expired.error';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { LiveEnvironmentNotAllowedError } from '../../domain/errors/live-environment-not-allowed.error';

describe('ConfirmPaymentUseCase', () => {
  const account = {
    id: 'account-1',
    totalBalance: 7855,
    addToPending: vi.fn(),
  };

  const store = {
    id: 'store-1',
    name: 'Hockpay Store',
  };

  it('builds the receipt from the payment payer snapshot', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      payerName: 'Visitante',
      payerEmail: 'guest@example.com',
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.TEST,
    });

    let savedReceipt: any;

    const unitOfWork = {
      execute: async (work: any) =>
        work({
          paymentRepository: {
            findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
            update: vi.fn(),
          },
          accountRepository: {
            findByStoreIdAndEnvironmentForUpdate: vi.fn().mockResolvedValue(account),
            update: vi.fn(),
          },
          transactionRepository: {
            save: vi.fn(),
          },
          bankAccountRepository: {},
          outboxWriter: {
            save: vi.fn(),
          },
          receiptRepository: {
            incrementCounter: vi.fn().mockResolvedValue(1),
            save: vi.fn(async (receipt: any) => {
              savedReceipt = receipt;
            }),
          },
          storeRepository: {
            findById: vi.fn().mockResolvedValue(store),
          },
          customerRepository: {},
        }),
    };

    const useCase = new ConfirmPaymentUseCase(unitOfWork);

    await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });

    expect(savedReceipt.payerName).toBe('Visitante');
    expect(savedReceipt.payerEmail).toBe('guest@example.com');
    // O recibo do Pix tambem diz o metodo, e nao tem cartao.
    expect(savedReceipt.toObject()).toMatchObject({ paymentMethod: 'PIX' });
    expect(savedReceipt.toObject().card).toBeUndefined();
  });

  it('locks payment, Pix charge and account before confirming a Pix payment', async () => {
    const pixCharge = PixCharge.create({
      storeId: 'store-1',
      amount: 7990,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'copy-paste',
      pixTxId: 'tx-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const payment = Payment.create({
      storeId: 'store-1',
      pixChargeId: pixCharge.id,
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.TEST,
    });
    const paymentRepository = {
      findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
      findByPixChargeIdAndStoreId: vi.fn().mockResolvedValue([payment]),
      update: vi.fn(),
    };
    const pixChargeRepository = {
      findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
      update: vi.fn(),
    };
    const accountRepository = {
      findByStoreIdAndEnvironmentForUpdate: vi.fn().mockResolvedValue(account),
      update: vi.fn(),
    };
    const unitOfWork = {
      execute: async (work: any) =>
        work({
          paymentRepository,
          pixChargeRepository,
          accountRepository,
          transactionRepository: {
            save: vi.fn(),
          },
          bankAccountRepository: {},
          outboxWriter: {
            save: vi.fn(),
          },
          receiptRepository: {
            incrementCounter: vi.fn().mockResolvedValue(1),
            save: vi.fn(),
          },
          storeRepository: {
            findById: vi.fn().mockResolvedValue(store),
          },
          customerRepository: {},
        }),
    };

    await new ConfirmPaymentUseCase(unitOfWork).execute({
      storeId: 'store-1',
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });

    expect(paymentRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      payment.id,
      'store-1',
    );
    expect(pixChargeRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      pixCharge.id,
      'store-1',
    );
    expect(accountRepository.findByStoreIdAndEnvironmentForUpdate).toHaveBeenCalledWith(
      'store-1',
      Environment.TEST,
    );
    expect(pixChargeRepository.update).toHaveBeenCalledWith(pixCharge);
  });

  it('rejects a Pix payment when the locked Pix charge is no longer open', async () => {
    const pixCharge = PixCharge.create({
      storeId: 'store-1',
      amount: 7990,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'copy-paste',
      pixTxId: 'tx-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    pixCharge.cancel();
    const payment = Payment.create({
      storeId: 'store-1',
      pixChargeId: pixCharge.id,
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.TEST,
    });
    const paymentRepository = {
      findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
      update: vi.fn(),
    };
    const pixChargeRepository = {
      findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
      update: vi.fn(),
    };
    const accountRepository = {
      findByStoreIdAndEnvironmentForUpdate: vi.fn(),
      update: vi.fn(),
    };
    const unitOfWork = {
      execute: async (work: any) =>
        work({
          paymentRepository,
          pixChargeRepository,
          accountRepository,
        }),
    };

    await expect(
      new ConfirmPaymentUseCase(unitOfWork).execute({
        storeId: 'store-1',
        paymentId: payment.id,
        callerEnvironment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PixChargeNotOpenError);

    expect(payment.status).toBe('PENDING');
    expect(pixCharge.status).toBe(PixChargeStatus.CANCELLED);
    expect(accountRepository.findByStoreIdAndEnvironmentForUpdate).not.toHaveBeenCalled();
    expect(paymentRepository.update).not.toHaveBeenCalled();
  });

  it('refuses to confirm a LIVE payment', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.LIVE,
    });
    const accountRepository = {
      findByStoreIdAndEnvironmentForUpdate: vi.fn(),
      update: vi.fn(),
    };
    const paymentRepository = {
      findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
      update: vi.fn(),
    };
    const unitOfWork = {
      execute: async (work: any) =>
        work({
          paymentRepository,
          accountRepository,
        }),
    };

    await expect(
      new ConfirmPaymentUseCase(unitOfWork).execute({
        storeId: 'store-1',
        paymentId: payment.id,
        callerEnvironment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(payment.status).toBe('PENDING');
    expect(accountRepository.findByStoreIdAndEnvironmentForUpdate).not.toHaveBeenCalled();
    expect(paymentRepository.update).not.toHaveBeenCalled();
  });

  it('falls back to the associated customer when the payment has no payer snapshot', async () => {
    const customer = Customer.create({
      storeId: 'store-1',
      name: 'Cliente Legado',
      email: 'legacy@example.com',
      document: new Document('52998224725'),
    });

    const payment = Payment.create({
      storeId: 'store-1',
      customerId: customer.id,
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.TEST,
    });

    let savedReceipt: any;
    const customerRepository = {
      findById: vi.fn().mockResolvedValue(customer),
    };

    const unitOfWork = {
      execute: async (work: any) =>
        work({
          paymentRepository: {
            findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
            update: vi.fn(),
          },
          accountRepository: {
            findByStoreIdAndEnvironmentForUpdate: vi.fn().mockResolvedValue(account),
            update: vi.fn(),
          },
          transactionRepository: {
            save: vi.fn(),
          },
          bankAccountRepository: {},
          outboxWriter: {
            save: vi.fn(),
          },
          receiptRepository: {
            incrementCounter: vi.fn().mockResolvedValue(1),
            save: vi.fn(async (receipt: any) => {
              savedReceipt = receipt;
            }),
          },
          storeRepository: {
            findById: vi.fn().mockResolvedValue(store),
          },
          customerRepository,
        }),
    };

    const useCase = new ConfirmPaymentUseCase(unitOfWork);

    await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      callerEnvironment: Environment.TEST,
    });

    expect(savedReceipt.payerName).toBe('Cliente Legado');
    expect(savedReceipt.payerDocument).toBe('52998224725');
    expect(savedReceipt.payerEmail).toBe('legacy@example.com');
    expect(customerRepository.findById).toHaveBeenCalledWith(customer.id);
  });

  it('persists the lazy expiration before refusing an expired payment', async () => {
    const pixCharge = PixCharge.create({
      storeId: 'store-1',
      amount: 7990,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'copy-paste',
      pixTxId: 'tx-1',
      expiresAt: new Date(Date.now() - 60_000),
    });
    const payment = Payment.create({
      storeId: 'store-1',
      pixChargeId: pixCharge.id,
      amount: 7990,
      fee: 135,
      netAmount: 7855,
      releaseDays: 30,
      expiresAt: new Date(Date.now() - 60_000),
      environment: Environment.TEST,
    });
    const repos = {
      paymentRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
        findByPixChargeIdAndStoreId: vi.fn().mockResolvedValue([payment]),
        update: vi.fn(),
      },
      pixChargeRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
        update: vi.fn(),
      },
      outboxWriter: { save: vi.fn() },
      paymentLinkRepository: {},
      storeRepository: { findById: vi.fn().mockResolvedValue(store) },
    };
    // Como o Prisma: um throw dentro do callback e rollback, e so o que
    // retorna chega ao commit.
    let committed = false;
    const unitOfWork = {
      execute: async (work: any) => {
        const result = await work(repos);
        committed = true;
        return result;
      },
    };

    await expect(
      new ConfirmPaymentUseCase(unitOfWork).execute({
        storeId: 'store-1',
        paymentId: payment.id,
        callerEnvironment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(PaymentExpiredError);

    expect(committed).toBe(true);
    expect(repos.paymentRepository.update).toHaveBeenCalledWith(payment);
    expect(payment.status).toBe(PaymentStatus.EXPIRED);
    expect(pixCharge.status).toBe(PixChargeStatus.EXPIRED);
    // Expirar aqui sem o evento faria o job achar o pagamento terminal e
    // nunca emitir payment.expired.
    expect(repos.outboxWriter.save.mock.calls.map(([event]) => event.eventType)).toEqual([
      'payment.expired',
    ]);
  });
});
