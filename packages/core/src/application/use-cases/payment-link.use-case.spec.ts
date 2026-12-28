import { describe, expect, it, vi } from 'vitest';
import { PixCharge, PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { Payment, PaymentMethod } from '../../domain/entities/payment.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { Environment } from '../../domain/value-objects/environment.vo';
import { InvalidLineItemsError } from '../../domain/errors/invalid-line-items.error';
import { InvalidPaymentAmountError } from '../../domain/errors/invalid-payment-amount.error';
import { ProductUnavailableError } from '../../domain/errors/product-unavailable.error';
import { LiveEnvironmentNotAllowedError } from '../../domain/errors/live-environment-not-allowed.error';
import { CancelPaymentLinkUseCase } from './cancel-payment-link.use-case';
import {
  CreatePaymentLinkUseCase,
  PaymentLinkInvalidExpirationError,
} from './create-payment-link.use-case';
import { FailPaymentLinkUseCase } from './fail-payment-link.use-case';
import { GetPaymentLinkUseCase } from './get-payment-link.use-case';
import { ListPaymentLinksUseCase } from './list-payment-links.use-case';
import { OpenPaymentLinkUseCase } from './open-payment-link.use-case';
import { PayPaymentLinkUseCase } from './pay-payment-link.use-case';
import { expectPublicPayment, makeFullPayment } from '../services/public-payment-view.test-support';
import { FeePolicy } from '../services/fee-policy.service';

describe('PaymentLink use cases', () => {
  it('creates an avulso payment link backed by an open Pix charge without creating a payment', async () => {
    const outboxWriter = { save: vi.fn() };
    const paymentLinkRepository = {
      save: vi.fn(),
    };
    const pixChargeRepository = {
      save: vi.fn(),
    };
    const storeRepository = {
      findById: vi.fn().mockResolvedValue({
        id: 'store-1',
        name: 'Hockpay Store',
        isActive: true,
        isLiveEnabled: () => true,
        termsFor: linkTerms,
      }),
    };
    const tokenGenerator = {
      generateBase64: vi.fn().mockReturnValue('public-token'),
    };
    const pixQrCodeGenerator = {
      generate: vi.fn().mockResolvedValue({
        qrCodeBase64: 'qr-code',
        copyPaste: 'pix-copy-paste',
        txId: 'pix-tx-id',
      }),
    };

    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: paymentLinkRepository,
        pixChargeRepository: pixChargeRepository,
        storeRepository: storeRepository,
        outboxWriter: outboxWriter,
      }),
      tokenGenerator as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 12990,
      title: 'Compra avulsa',
    });

    expect(result.paymentLink.checkoutUrl).toBe('http://localhost:3333/pay/public-token');
    expect(result.paymentLink.status).toBe('ACTIVE');
    expect(result.paymentLink.expiresAt).toBeNull();
    expect(result.paymentLink.paymentId).toBeNull();
    expect(result.paymentLink.pixCharge.status).toBe(PixChargeStatus.OPEN);
    expect(result.paymentLink.pixCharge.expiresAt).toBeUndefined();
    expect(pixChargeRepository.save).toHaveBeenCalledOnce();
    expect(paymentLinkRepository.save).toHaveBeenCalledOnce();
    expect(pixChargeRepository.save.mock.calls[0][0].expiresAt).toBeUndefined();
    expect(paymentLinkRepository.save.mock.calls[0][0].expiresAt).toBeNull();

    // Links tambem nascem pelo dashboard: sem este evento um backend so ficaria
    // sabendo da existencia do link quando alguem pagasse.
    const created = outboxWriter.save.mock.calls[0][0];
    expect(created.eventType).toBe('payment_link.created');
    expect(created.aggregateType).toBe('PaymentLink');
    expect(created.aggregateId).toBe(result.paymentLink.id);
    expect(created.version).toBe(1);
    expect(created.payload).toMatchObject({
      status: 'ACTIVE',
      amount: 12990,
      checkout_url: 'http://localhost:3333/pay/public-token',
      storeId: 'store-1',
    });
    expect(created.payload).not.toHaveProperty('pixCharge');
  });

  it('creates the link only inside the UnitOfWork, so a failed event rolls back link and charge', async () => {
    const paymentLinkRepository = { save: vi.fn() };
    const pixChargeRepository = { save: vi.fn() };
    const unitOfWork = rollbackOnThrow({
      paymentLinkRepository,
      pixChargeRepository,
      outboxWriter: { save: vi.fn().mockRejectedValue(new Error('outbox down')) },
      storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
    });
    const useCase = new CreatePaymentLinkUseCase(
      unitOfWork,
      { generateBase64: vi.fn().mockReturnValue('public-token') } as any,
      {
        generate: vi.fn().mockResolvedValue({
          qrCodeBase64: 'qr-code',
          copyPaste: 'pix-copy-paste',
          txId: 'pix-tx-id',
        }),
      },
      'http://localhost:3333',
      'test@hockpay.com',
    );

    await expect(useCase.execute({ storeId: 'store-1', amount: 12990 })).rejects.toThrow(
      'outbox down',
    );

    // Gravou link e cobranca, mas dentro da transacao que nao comitou.
    expect(paymentLinkRepository.save).toHaveBeenCalledOnce();
    expect(pixChargeRepository.save).toHaveBeenCalledOnce();
    expect(unitOfWork.committed()).toBe(false);
  });

  it('rejects a payment link that provides both amount and items', async () => {
    const pixQrCodeGenerator = {
      generate: vi.fn(),
    };
    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: { save: vi.fn() },
        pixChargeRepository: { save: vi.fn() },
        storeRepository: {
          findById: vi.fn().mockResolvedValue({
            id: 'store-1',
            name: 'Hockpay Store',
            isActive: true,
            isLiveEnabled: () => true,
            termsFor: linkTerms,
          }),
        },
        productRepository: { findByIdAndStoreId: vi.fn() },
        outboxWriter: { save: vi.fn() },
      }),
      { generateBase64: vi.fn().mockReturnValue('public-token') } as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );

    await expect(
      useCase.execute({
        storeId: 'store-1',
        amount: 12990,
        items: [{ productId: 'prod-1' }],
      }),
    ).rejects.toBeInstanceOf(InvalidLineItemsError);
    expect(pixQrCodeGenerator.generate).not.toHaveBeenCalled();
  });

  it('prices a payment link from catalog items and snapshots them on the link', async () => {
    const paymentLinkRepository = { save: vi.fn() };
    const pixChargeRepository = { save: vi.fn() };
    const productRepository = {
      findByIdAndStoreId: vi.fn().mockResolvedValue({
        id: 'prod-1',
        externalId: 'sku-1',
        name: 'Camiseta',
        description: 'Algodao',
        price: 4500,
        imageUrl: 'https://cdn.example/camiseta.png',
        isActive: true,
      }),
    };
    const pixQrCodeGenerator = {
      generate: vi.fn().mockResolvedValue({
        qrCodeBase64: 'qr-code',
        copyPaste: 'pix-copy-paste',
        txId: 'pix-tx-id',
      }),
    };

    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: paymentLinkRepository,
        pixChargeRepository: pixChargeRepository,
        storeRepository: {
          findById: vi.fn().mockResolvedValue({
            id: 'store-1',
            name: 'Hockpay Store',
            isActive: true,
            isLiveEnabled: () => true,
            termsFor: linkTerms,
          }),
        },
        productRepository: productRepository,
        outboxWriter: { save: vi.fn() },
      }),
      { generateBase64: vi.fn().mockReturnValue('public-token') } as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );

    const result = await useCase.execute({
      storeId: 'store-1',
      items: [{ productId: 'prod-1', quantity: 3 }],
    });

    // O valor do link vem da soma dos itens, nunca do cliente.
    expect(result.paymentLink.amount).toBe(13500);
    expect(pixQrCodeGenerator.generate).toHaveBeenCalledWith(
      expect.objectContaining({ amountInCents: 13500 }),
    );

    const savedLink = paymentLinkRepository.save.mock.calls[0][0];
    expect(savedLink.amount).toBe(13500);
    expect(savedLink.items).toEqual([
      expect.objectContaining({
        productId: 'prod-1',
        productExternalId: 'sku-1',
        name: 'Camiseta',
        quantity: 3,
        unitPrice: 4500,
        totalPrice: 13500,
      }),
    ]);
    // A PixCharge congela o mesmo valor: o BR Code nao acompanha o catalogo.
    expect(pixChargeRepository.save.mock.calls[0][0].amount).toBe(13500);
  });

  it('refuses a payment link that references an archived product', async () => {
    const pixQrCodeGenerator = { generate: vi.fn() };
    const productRepository = {
      findByIdAndStoreId: vi.fn().mockResolvedValue({
        id: 'prod-1',
        name: 'Camiseta',
        price: 4500,
        isActive: false,
      }),
    };

    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: { save: vi.fn() },
        pixChargeRepository: { save: vi.fn() },
        storeRepository: {
          findById: vi.fn().mockResolvedValue({
            id: 'store-1',
            name: 'Hockpay Store',
            isActive: true,
            isLiveEnabled: () => true,
            termsFor: linkTerms,
          }),
        },
        productRepository: productRepository,
        outboxWriter: { save: vi.fn() },
      }),
      { generateBase64: vi.fn().mockReturnValue('public-token') } as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );

    await expect(
      useCase.execute({ storeId: 'store-1', items: [{ productId: 'prod-1' }] }),
    ).rejects.toBeInstanceOf(ProductUnavailableError);
    expect(pixQrCodeGenerator.generate).not.toHaveBeenCalled();
  });

  it('refuses a payment link whose amount does not cover the store fee', async () => {
    const paymentLinkRepository = { save: vi.fn() };
    const pixChargeRepository = { save: vi.fn() };
    const outboxWriter = { save: vi.fn() };
    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: paymentLinkRepository,
        pixChargeRepository: pixChargeRepository,
        storeRepository: {
          findById: vi.fn().mockResolvedValue({
            id: 'store-1',
            name: 'Hockpay Store',
            isActive: true,
            isLiveEnabled: () => true,
            termsFor: () => ({ feePercent: 1.5, feeFixed: 15, releaseDays: 30 }),
          }),
        },
        outboxWriter: outboxWriter,
      }),
      { generateBase64: vi.fn().mockReturnValue('public-token') } as any,
      { generate: vi.fn() },
      'http://localhost:3333',
      'test@hockpay.com',
    );

    // R$0,10 com 1,5% + 15 centavos: o link nascia ACTIVE e todo pagamento
    // morria em INVALID_PAYMENT_AMOUNT.
    await expect(useCase.execute({ storeId: 'store-1', amount: 10 })).rejects.toBeInstanceOf(
      InvalidPaymentAmountError,
    );
    expect(pixChargeRepository.save).not.toHaveBeenCalled();
    expect(paymentLinkRepository.save).not.toHaveBeenCalled();
    expect(outboxWriter.save).not.toHaveBeenCalled();
  });

  it('applies a future expiration to both the payment link and Pix charge', async () => {
    const paymentLinkRepository = {
      save: vi.fn(),
    };
    const pixChargeRepository = {
      save: vi.fn(),
    };
    const storeRepository = {
      findById: vi.fn().mockResolvedValue({
        id: 'store-1',
        name: 'Hockpay Store',
        isActive: true,
        isLiveEnabled: () => true,
        termsFor: linkTerms,
      }),
    };
    const tokenGenerator = {
      generateBase64: vi.fn().mockReturnValue('public-token'),
    };
    const pixQrCodeGenerator = {
      generate: vi.fn().mockResolvedValue({
        qrCodeBase64: 'qr-code',
        copyPaste: 'pix-copy-paste',
        txId: 'pix-tx-id',
      }),
    };

    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: paymentLinkRepository,
        pixChargeRepository: pixChargeRepository,
        storeRepository: storeRepository,
        outboxWriter: { save: vi.fn() },
      }),
      tokenGenerator as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );
    const expiresAt = new Date(Date.now() + 60_000);

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 12990,
      expiresAt,
    });

    expect(result.paymentLink.expiresAt).toBe(expiresAt);
    expect(result.paymentLink.pixCharge.expiresAt).toBe(expiresAt);
    expect(pixChargeRepository.save.mock.calls[0][0].expiresAt).toBe(expiresAt);
    expect(paymentLinkRepository.save.mock.calls[0][0].expiresAt).toBe(expiresAt);
  });

  it('rejects payment links with a past expiration', async () => {
    const paymentLinkRepository = {
      save: vi.fn(),
    };
    const pixChargeRepository = {
      save: vi.fn(),
    };
    const storeRepository = {
      findById: vi.fn().mockResolvedValue({
        id: 'store-1',
        name: 'Hockpay Store',
        isActive: true,
        isLiveEnabled: () => true,
        termsFor: linkTerms,
      }),
    };
    const tokenGenerator = {
      generateBase64: vi.fn().mockReturnValue('public-token'),
    };
    const pixQrCodeGenerator = {
      generate: vi.fn(),
    };

    const useCase = new CreatePaymentLinkUseCase(
      transaction({
        paymentLinkRepository: paymentLinkRepository,
        pixChargeRepository: pixChargeRepository,
        storeRepository: storeRepository,
        outboxWriter: { save: vi.fn() },
      }),
      tokenGenerator as any,
      pixQrCodeGenerator,
      'http://localhost:3333',
      'test@hockpay.com',
    );

    await expect(
      useCase.execute({
        storeId: 'store-1',
        amount: 12990,
        expiresAt: new Date(Date.now() - 60_000),
      }),
    ).rejects.toThrow(PaymentLinkInvalidExpirationError);
    expect(pixQrCodeGenerator.generate).not.toHaveBeenCalled();
    expect(pixChargeRepository.save).not.toHaveBeenCalled();
    expect(paymentLinkRepository.save).not.toHaveBeenCalled();
  });

  it('does not expire an open Pix charge without an expiration date', () => {
    const charge = PixCharge.create({
      storeId: 'store-1',
      amount: 12990,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'pix-copy-paste',
      pixTxId: 'pix-tx-id',
      expiresAt: null,
    });

    expect(charge.hasExpired(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000))).toBe(false);
  });

  it('passes the hasFailures list filter to the repository', async () => {
    const repository = {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        stats: {
          total: 0,
          active: 0,
          opened: 0,
          pending: 0,
          paid: 0,
          expired: 0,
          cancelled: 0,
          conversionRate: 0,
          paidAmount: 0,
        },
      }),
    };
    const useCase = new ListPaymentLinksUseCase(repository as any);

    await useCase.execute({
      storeId: 'store-1',
      environment: Environment.TEST,
      page: 1,
      limit: 20,
      hasFailures: true,
    });

    expect(repository.list).toHaveBeenCalledWith({
      storeId: 'store-1',
      environment: Environment.TEST,
      page: 1,
      limit: 20,
      hasFailures: true,
    });
  });

  it('records the first opening without creating a payment', async () => {
    const paymentLinkRepository = {
      findPublicByToken: vi.fn().mockResolvedValue({
        id: 'link-1',
        storeId: 'store-1',
        pixChargeId: 'charge-1',
        publicToken: 'public-token',
        amount: 5000,
        currency: 'BRL',
        environment: Environment.TEST,
        title: 'Venda avulsa',
        description: null,
        internalReference: null,
        expiresAt: null,
        openedAt: null,
        cancelledAt: null,
        items: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        checkoutUrl: 'http://localhost:3333/pay/public-token',
        status: 'ACTIVE',
        paymentId: null,
        paymentStatus: null,
        pixCharge: {
          id: 'charge-1',
          storeId: 'store-1',
          amount: 5000,
          currency: 'BRL',
          status: PixChargeStatus.OPEN,
          pixQrCode: 'qr-code',
          pixCopyPaste: 'pix-copy-paste',
          pixTxId: 'pix-tx-id',
          expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        failedPaymentCount: 0,
        lastPaymentId: null,
        lastPaymentStatus: null,
        lastPayment: null,
        lastFailedAt: null,
      }),
      update: vi.fn(),
      markOpened: vi.fn(),
    };

    const useCase = new OpenPaymentLinkUseCase(paymentLinkRepository as any);

    const result = await useCase.execute({
      publicToken: 'public-token',
    });

    // A abertura alimenta `linksOpened` da visao geral, que voltava sempre 0
    // porque nada gravava `openedAt`. A escrita e a dedicada, nunca o
    // `update(link)` com o agregado lido sem lock.
    expect(paymentLinkRepository.update).not.toHaveBeenCalled();
    expect(paymentLinkRepository.markOpened).toHaveBeenCalledWith('link-1', expect.any(Date));
    expect(result.paymentLink.status).toBe('OPENED');
    expect(result.paymentLink.id).toBe('link-1');
    expect(result.pixCharge.pixTxId).toBe('pix-tx-id');
    expect(result.lastPayment).toBeNull();
    expect(result.actions.canPay).toBe(true);
  });

  it('returns the last failed payment while keeping the link payable', async () => {
    const paymentLinkRepository = {
      findPublicByToken: vi.fn().mockResolvedValue({
        id: 'link-1',
        storeId: 'store-1',
        pixChargeId: 'charge-1',
        publicToken: 'public-token',
        amount: 5000,
        currency: 'BRL',
        environment: Environment.TEST,
        title: null,
        description: null,
        internalReference: null,
        expiresAt: null,
        openedAt: null,
        cancelledAt: null,
        items: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        checkoutUrl: 'http://localhost:3333/pay/public-token',
        status: 'ACTIVE',
        paymentId: 'payment-1',
        paymentStatus: PaymentStatus.FAILED,
        pixCharge: {
          id: 'charge-1',
          storeId: 'store-1',
          amount: 5000,
          currency: 'BRL',
          status: PixChargeStatus.OPEN,
          pixQrCode: 'qr-code',
          pixCopyPaste: 'pix-copy-paste',
          pixTxId: 'pix-tx-id',
          expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        failedPaymentCount: 1,
        lastPaymentId: 'payment-1',
        lastPaymentStatus: PaymentStatus.FAILED,
        lastPayment: {
          id: 'payment-1',
          storeId: 'store-1',
          amount: 5000,
          fee: 90,
          netAmount: 4910,
          currency: 'BRL',
          status: PaymentStatus.FAILED,
          environment: 'TEST',
          paymentMethod: 'PIX',
          totalRefunded: 0,
          expiresAt: new Date(Date.now() + 60_000),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        lastFailedAt: new Date(),
      }),
      markOpened: vi.fn(),
    };

    const useCase = new OpenPaymentLinkUseCase(paymentLinkRepository as any);
    const result = await useCase.execute({ publicToken: 'public-token' });

    expect(result.lastPayment?.status).toBe(PaymentStatus.FAILED);
    expect(result.actions.canPay).toBe(true);
  });

  it('does not hand the previous payer to whoever opens a paid link', async () => {
    // O token do link e feito para ser divulgado: o comprovante do link pago
    // nao pode carregar CPF, nome e e-mail de quem pagou, nem a taxa e a
    // referencia interna do lojista.
    const paymentLinkRepository = {
      findPublicByToken: vi.fn().mockResolvedValue({
        ...makeOpenableLinkItem({ status: 'PAID' }),
        lastPayment: makeFullPayment(),
      }),
      markOpened: vi.fn(),
    };

    const useCase = new OpenPaymentLinkUseCase(paymentLinkRepository as any);
    const result = await useCase.execute({ publicToken: 'public-token' });

    expect(result.lastPayment).toMatchObject({ id: 'payment-1', status: PaymentStatus.CONFIRMED });
    expectPublicPayment(result.lastPayment);
    expect(result.pixCharge).not.toHaveProperty('storeId');
    expect(result.pixCharge.pixCopyPaste).toBe('pix-copy-paste');
  });

  it('keeps the first opening when the link is opened again', async () => {
    const openedAt = new Date('2026-05-15T12:02:00.000Z');
    const paymentLinkRepository = {
      findPublicByToken: vi
        .fn()
        .mockResolvedValue(makeOpenableLinkItem({ openedAt, status: 'OPENED' })),
      markOpened: vi.fn(),
    };

    const useCase = new OpenPaymentLinkUseCase(paymentLinkRepository as any);
    const result = await useCase.execute({ publicToken: 'public-token' });

    expect(paymentLinkRepository.markOpened).not.toHaveBeenCalled();
    expect(result.paymentLink.status).toBe('OPENED');
  });

  it('does not count reopening a paid link as an opening', async () => {
    // O lojista pode forcar o desfecho pelo console sem que ninguem abra o
    // link; o comprador que depois abre o comprovante nao e abertura do funil.
    const paymentLinkRepository = {
      findPublicByToken: vi.fn().mockResolvedValue(makeOpenableLinkItem({ status: 'PAID' })),
      markOpened: vi.fn(),
    };

    const useCase = new OpenPaymentLinkUseCase(paymentLinkRepository as any);
    const result = await useCase.execute({ publicToken: 'public-token' });

    expect(paymentLinkRepository.markOpened).not.toHaveBeenCalled();
    expect(result.paymentLink.status).toBe('PAID');
    expect(result.actions.canPay).toBe(false);
  });

  it('returns payment link detail attempts from the repository', async () => {
    const attempts = [
      { id: 'payment-1', attemptNumber: 1, attemptCount: 2 },
      { id: 'payment-2', attemptNumber: 2, attemptCount: 2 },
    ];
    const repository = {
      findListItemByIdAndStoreId: vi.fn().mockResolvedValue({
        id: 'link-1',
        storeId: 'store-1',
        environment: Environment.TEST,
        attempts,
      }),
    };
    const useCase = new GetPaymentLinkUseCase(repository as any);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });

    expect(repository.findListItemByIdAndStoreId).toHaveBeenCalledWith('link-1', 'store-1');
    expect(result.paymentLink.attempts).toEqual(attempts);
  });

  it('does not return a LIVE payment link to a TEST caller', async () => {
    const repository = {
      findListItemByIdAndStoreId: vi.fn().mockResolvedValue({
        id: 'link-1',
        storeId: 'store-1',
        environment: Environment.LIVE,
      }),
    };
    const useCase = new GetPaymentLinkUseCase(repository as never);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentLinkId: 'link-1',
        environment: Environment.TEST,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_LINK_NOT_FOUND' });
  });

  it('cancels PaymentLink and PixCharge through locked transactional repositories', async () => {
    const { useCase, link, charge, paymentLinkRepository, pixChargeRepository, outboxWriter } =
      makeCancelPaymentLinkSut({
        linkEnvironment: Environment.TEST,
      });

    await useCase.execute({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });

    expect(paymentLinkRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      'link-1',
      'store-1',
    );
    expect(pixChargeRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      'charge-1',
      'store-1',
    );
    expect(link.cancel).toHaveBeenCalledOnce();
    expect(paymentLinkRepository.update).toHaveBeenCalledWith(link);
    expect(pixChargeRepository.update).toHaveBeenCalledWith(charge);
    expect(charge.status).toBe(PixChargeStatus.CANCELLED);

    // O payload sai com o status de depois do cancelamento, nao com o de antes.
    const cancelled = outboxWriter.save.mock.calls[0][0];
    expect(cancelled.eventType).toBe('payment_link.cancelled');
    expect(cancelled.aggregateType).toBe('PaymentLink');
    expect(cancelled.payload).toMatchObject({ status: 'CANCELLED' });
  });

  it('cancels only inside the UnitOfWork, so a failed event rolls back link and charge', async () => {
    const { useCase, paymentLinkRepository, pixChargeRepository, outboxWriter, unitOfWork } =
      makeCancelPaymentLinkSut({ linkEnvironment: Environment.TEST });
    outboxWriter.save.mockRejectedValueOnce(new Error('outbox down'));

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentLinkId: 'link-1',
        environment: Environment.TEST,
      }),
    ).rejects.toThrow('outbox down');

    // Sem UnitOfWork o cancel salvava link e cobranca e so entao lancava.
    expect(paymentLinkRepository.update).toHaveBeenCalledOnce();
    expect(pixChargeRepository.update).toHaveBeenCalledOnce();
    expect(unitOfWork.committed()).toBe(false);
  });

  it('refuses a TEST caller cancelling a LIVE payment link without touching the charge', async () => {
    const { useCase, link, charge, paymentLinkRepository, pixChargeRepository, outboxWriter } =
      makeCancelPaymentLinkSut({
        linkEnvironment: Environment.LIVE,
      });

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentLinkId: 'link-1',
        environment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(link.cancel).not.toHaveBeenCalled();
    expect(paymentLinkRepository.update).not.toHaveBeenCalled();
    expect(pixChargeRepository.findByIdAndStoreIdForUpdate).not.toHaveBeenCalled();
    expect(pixChargeRepository.update).not.toHaveBeenCalled();
    expect(charge.status).toBe(PixChargeStatus.OPEN);
    expect(outboxWriter.save).not.toHaveBeenCalled();
  });

  it('allows a LIVE caller to cancel a LIVE payment link', async () => {
    const { useCase, link, paymentLinkRepository } = makeCancelPaymentLinkSut({
      linkEnvironment: Environment.LIVE,
    });

    await useCase.execute({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.LIVE,
    });

    expect(link.cancel).toHaveBeenCalledOnce();
    expect(paymentLinkRepository.update).toHaveBeenCalledWith(link);
  });

  it('refuses a LIVE caller cancelling a TEST payment link', async () => {
    const { useCase, link, charge, outboxWriter } = makeCancelPaymentLinkSut({
      linkEnvironment: Environment.TEST,
    });

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentLinkId: 'link-1',
        environment: Environment.LIVE,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(link.cancel).not.toHaveBeenCalled();
    expect(charge.status).toBe(PixChargeStatus.OPEN);
    expect(outboxWriter.save).not.toHaveBeenCalled();
  });

  it('does not emit payment_link.cancelled again for a link already cancelled', async () => {
    const { useCase, link, paymentLinkRepository, outboxWriter } = makeCancelPaymentLinkSut({
      linkEnvironment: Environment.TEST,
      alreadyCancelled: true,
    });

    await useCase.execute({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });

    expect(link.cancel).not.toHaveBeenCalled();
    expect(paymentLinkRepository.update).not.toHaveBeenCalled();
    expect(outboxWriter.save).not.toHaveBeenCalled();
  });

  it('treats cancelling a link whose charge already expired as a no-op without an event', async () => {
    const { useCase, link, charge, pixChargeRepository, outboxWriter } = makeCancelPaymentLinkSut({
      linkEnvironment: Environment.TEST,
      chargeStatus: PixChargeStatus.EXPIRED,
    });

    await useCase.execute({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });

    expect(link.cancel).not.toHaveBeenCalled();
    expect(pixChargeRepository.update).not.toHaveBeenCalled();
    expect(charge.status).toBe(PixChargeStatus.EXPIRED);
    expect(outboxWriter.save).not.toHaveBeenCalled();
  });

  it.each(['pay', 'fail'] as const)(
    'commits the expiration of a lapsed link charge before refusing to %s it',
    async (action) => {
      const item = makePaymentLinkListItem();
      const pixCharge = makePixChargeFromItem({
        ...item,
        pixCharge: { ...item.pixCharge, expiresAt: new Date(Date.now() - 60_000) },
      });
      const repos = {
        paymentLinkRepository: {
          findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
          findListItemByIdAndStoreId: vi.fn().mockResolvedValue({ ...item, status: 'EXPIRED' }),
        },
        pixChargeRepository: {
          findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
          update: vi.fn(),
        },
        storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
        paymentRepository: { save: vi.fn() },
        outboxWriter: { save: vi.fn() },
      };
      // Rollback em throw, como o $transaction do Prisma.
      let committed = false;
      const unitOfWork = {
        execute: async (work: any) => {
          const result = await work(repos);
          committed = true;
          return result;
        },
      };
      const UseCase = action === 'pay' ? PayPaymentLinkUseCase : FailPaymentLinkUseCase;
      const useCase = new UseCase({} as any, unitOfWork, {} as any);

      await expect(
        useCase.execute({
          publicToken: 'public-token',
          environment: Environment.TEST,
          customer: { document: '52998224725' },
        }),
      ).rejects.toThrow('Payment link has expired');

      expect(committed).toBe(true);
      expect(pixCharge.status).toBe(PixChargeStatus.EXPIRED);
      expect(repos.pixChargeRepository.update).toHaveBeenCalledWith(pixCharge);
      expect(repos.paymentRepository.save).not.toHaveBeenCalled();
      expect(repos.outboxWriter.save.mock.calls.map(([event]) => event.eventType)).toEqual([
        'payment_link.expired',
      ]);
    },
  );

  it('creates a failed payment link attempt and keeps the PixCharge open', async () => {
    const item = makePaymentLinkListItem();
    let savedPayment: Payment | null = null;
    const outboxWriter = { save: vi.fn() };
    const paymentRepository = {
      save: vi.fn(async (payment: Payment) => {
        savedPayment = payment;
      }),
      findByPixChargeIdAndStoreId: vi.fn(async () => [savedPayment]),
    };
    const unitOfWork = {
      execute: vi.fn((handler) =>
        handler({
          paymentLinkRepository: {
            findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
            findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
          },
          pixChargeRepository: {
            findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(makePixChargeFromItem(item)),
            update: vi.fn(),
          },
          storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
          paymentRepository,
          outboxWriter,
        }),
      ),
    };
    const useCase = new FailPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      unitOfWork,
      new FeePolicy(),
    );

    const result = await useCase.execute({
      publicToken: 'public-token',
      environment: Environment.TEST,
      reason: 'card_declined',
    });

    expect(result.payment.status).toBe(PaymentStatus.FAILED);
    expect(result.payment.failedReason).toBe('card_declined');
    expect(result.payment).toMatchObject({ fee: 90, netAmount: 4910 });
    expect((savedPayment as Payment | null)?.releaseDays).toBe(0);
    expect(result.payment.attemptNumber).toBe(1);
    expect(result.payment.pixCharge?.status).toBe(PixChargeStatus.OPEN);
    expect(outboxWriter.save.mock.calls[0][0].eventType).toBe('payment.failed');
  });

  it('numbers multiple failed attempts before a payment link is paid', async () => {
    const item = makePaymentLinkListItem();
    const previousPayment = Payment.reconstitute({
      id: 'payment-1',
      storeId: 'store-1',
      pixChargeId: 'charge-1',
      amount: 5000,
      fee: 90,
      netAmount: 4910,
      currency: 'BRL',
      status: PaymentStatus.FAILED,
      environment: Environment.TEST,
      paymentMethod: PaymentMethod.PIX,
      totalRefunded: 0,
      pixCharge: item.pixCharge,
      expiresAt: new Date(Date.now() + 60_000),
      failedReason: 'first failure',
      metadata: {
        origin: 'payment_link',
        paymentLinkId: 'link-1',
      },
      createdAt: new Date('2026-05-15T10:00:00.000Z'),
      updatedAt: new Date('2026-05-15T10:00:00.000Z'),
    });
    let savedPayment: Payment | null = null;
    const paymentRepository = {
      save: vi.fn(async (payment: Payment) => {
        savedPayment = payment;
      }),
      findByPixChargeIdAndStoreId: vi.fn(async () => [previousPayment, savedPayment]),
    };
    const useCase = new FailPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      {
        execute: vi.fn((handler) =>
          handler({
            paymentLinkRepository: {
              findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
              findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
            },
            pixChargeRepository: {
              findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(makePixChargeFromItem(item)),
              update: vi.fn(),
            },
            storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
            paymentRepository,
            outboxWriter: { save: vi.fn() },
          }),
        ),
      },
      new FeePolicy(),
    );

    const result = await useCase.execute({
      publicToken: 'public-token',
      environment: Environment.TEST,
    });

    expect(result.payment.attemptNumber).toBe(2);
    expect(result.payment.attemptCount).toBe(2);
    expect(result.payment.isLatestAttempt).toBe(true);
  });

  it('creates and confirms a payment link attempt in one transaction', async () => {
    const item = makePaymentLinkListItem();
    let savedPayment: Payment | null = null;
    const pixCharge = makePixChargeFromItem(item);
    const outboxWriter = { save: vi.fn() };
    const account = {
      id: 'account-1',
      totalBalance: 4910,
      addToPending: vi.fn(),
    };
    const useCase = new PayPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      {
        execute: vi.fn((handler) =>
          handler({
            paymentLinkRepository: {
              findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
              findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
            },
            pixChargeRepository: {
              findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
              update: vi.fn(),
            },
            storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
            customerRepository: {
              findByDocument: vi.fn().mockResolvedValue(null),
              save: vi.fn(),
              findById: vi.fn().mockResolvedValue({
                name: 'Ana',
                email: undefined,
                document: { value: '52998224725' },
              }),
            },
            paymentRepository: {
              save: vi.fn(async (payment: Payment) => {
                savedPayment = payment;
              }),
              update: vi.fn(),
              findByPixChargeIdAndStoreId: vi.fn(async () => [savedPayment]),
            },
            accountRepository: {
              findByStoreIdAndEnvironmentForUpdate: vi.fn().mockResolvedValue(account),
              update: vi.fn(),
            },
            transactionRepository: { save: vi.fn() },
            receiptRepository: {
              incrementCounter: vi.fn().mockResolvedValue(1),
              save: vi.fn(),
            },
            outboxWriter,
          }),
        ),
      },
      new FeePolicy(),
    );

    const result = await useCase.execute({
      publicToken: 'public-token',
      environment: Environment.TEST,
      requestId: 'req-1',
      customer: { document: '52998224725', name: 'Ana' },
    });

    expect(account.addToPending).toHaveBeenCalledWith(4910);
    // A ordem importa: quem assina os dois le a confirmacao do pagamento antes
    // do fechamento do link.
    expect(outboxWriter.save.mock.calls.map((call) => call[0].eventType)).toEqual([
      'payment.created',
      'payment.confirmed',
      'payment_link.paid',
    ]);
    const linkPaid = outboxWriter.save.mock.calls[2][0];
    expect(linkPaid.aggregateType).toBe('PaymentLink');
    expect(linkPaid.aggregateId).toBe(item.id);
    expect(linkPaid.version).toBe(1);
    // O QR em base64 e a lista de tentativas ficam de fora do envelope.
    expect(linkPaid.payload).not.toHaveProperty('pixCharge');
    expect(linkPaid.payload).not.toHaveProperty('attempts');
    expect(linkPaid.payload).not.toHaveProperty('publicToken');
    expect(result.payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(result.payment.pixCharge?.status).toBe(PixChargeStatus.PAID);
    expect(result.payment.customerId).toBeDefined();
    // A linha do Pix: 0% + 90, com 0 dias. O prazo vira a data na confirmacao: a propria
    // confirmacao. O payment.created sai antes dela, sem data.
    expect(result.payment).toMatchObject({ fee: 90, netAmount: 4910 });
    expect(result.payment.paidAt).toBeInstanceOf(Date);
    expect(result.payment.expectedReleaseAt).toEqual(result.payment.paidAt);
    expect(outboxWriter.save.mock.calls[0][0].payload.expectedReleaseAt).toBeUndefined();
    expect(outboxWriter.save.mock.calls[1][0].payload.expectedReleaseAt).toEqual(
      result.payment.paidAt,
    );
  });

  it('rejects public pay without a customer document', async () => {
    const item = makePaymentLinkListItem();
    const useCase = new PayPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      {
        execute: vi.fn((handler) =>
          handler({
            paymentLinkRepository: {
              findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
              findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
            },
            pixChargeRepository: {
              findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(makePixChargeFromItem(item)),
              update: vi.fn(),
            },
            storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
            customerRepository: {
              findByDocument: vi.fn(),
              save: vi.fn(),
            },
            paymentRepository: { save: vi.fn() },
          }),
        ),
      },
      { calculate: vi.fn() },
    );

    await expect(
      useCase.execute({
        publicToken: 'public-token',
        environment: Environment.TEST,
      }),
    ).rejects.toMatchObject({ code: 'CUSTOMER_DOCUMENT_REQUIRED' });
  });

  it('does not create a second confirmed payment when the locked PixCharge is already paid', async () => {
    const item = makePaymentLinkListItem();
    const pixCharge = makePixChargeFromItem(item);
    let savedPayment: Payment | null = null;
    const paymentRepository = {
      save: vi.fn(async (payment: Payment) => {
        savedPayment = payment;
      }),
      update: vi.fn(),
      findByPixChargeIdAndStoreId: vi.fn(async () => (savedPayment ? [savedPayment] : [])),
    };
    const account = {
      id: 'account-1',
      totalBalance: 4910,
      addToPending: vi.fn(),
    };
    const useCase = new PayPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      {
        execute: vi.fn((handler) =>
          handler({
            paymentLinkRepository: {
              findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
              findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
            },
            pixChargeRepository: {
              findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(pixCharge),
              update: vi.fn(),
            },
            storeRepository: { findById: vi.fn().mockResolvedValue(makeStore()) },
            customerRepository: {
              findByDocument: vi.fn().mockResolvedValue(null),
              save: vi.fn(),
              findById: vi.fn().mockResolvedValue({
                name: 'Ana',
                email: undefined,
                document: { value: '52998224725' },
              }),
            },
            paymentRepository,
            accountRepository: {
              findByStoreIdAndEnvironmentForUpdate: vi.fn().mockResolvedValue(account),
              update: vi.fn(),
            },
            transactionRepository: { save: vi.fn() },
            receiptRepository: {
              incrementCounter: vi.fn().mockResolvedValue(1),
              save: vi.fn(),
            },
            outboxWriter: { save: vi.fn() },
          }),
        ),
      },
      new FeePolicy(),
    );

    const first = await useCase.execute({
      publicToken: 'public-token',
      environment: Environment.TEST,
      customer: { document: '52998224725', name: 'Ana' },
    });
    const second = await useCase.execute({
      publicToken: 'public-token',
      environment: Environment.TEST,
      customer: { document: '52998224725', name: 'Ana' },
    });

    expect(second.payment.id).toBe(first.payment.id);
    expect(paymentRepository.save).toHaveBeenCalledOnce();
    expect(account.addToPending).toHaveBeenCalledOnce();
  });

  it('rejects public payment link simulation for LIVE links before saving payment', async () => {
    const item = {
      ...makePaymentLinkListItem(),
      environment: Environment.LIVE,
    };
    const paymentRepository = {
      save: vi.fn(),
    };
    const useCase = new PayPaymentLinkUseCase(
      { findPublicByToken: vi.fn().mockResolvedValue(item) } as any,
      {
        execute: vi.fn((handler) =>
          handler({
            paymentLinkRepository: {
              findPublicByTokenForUpdate: vi.fn().mockResolvedValue(item),
              findListItemByIdAndStoreId: vi.fn().mockResolvedValue(item),
            },
            pixChargeRepository: {
              findByIdAndStoreIdForUpdate: vi.fn(),
              update: vi.fn(),
            },
            paymentRepository,
          }),
        ),
      },
      { calculate: vi.fn() },
    );

    await expect(
      useCase.execute({
        publicToken: 'public-token',
        environment: Environment.TEST,
      }),
    ).rejects.toMatchObject({ code: 'LIVE_ENVIRONMENT_NOT_ALLOWED' });

    expect(paymentRepository.save).not.toHaveBeenCalled();
  });
});

function makeCancelPaymentLinkSut(options: {
  linkEnvironment: Environment;
  alreadyCancelled?: boolean;
  chargeStatus?: PixChargeStatus;
}) {
  const link = {
    pixChargeId: 'charge-1',
    environment: options.linkEnvironment,
    cancel: vi.fn(),
    isCancelled: vi.fn(() => options.alreadyCancelled ?? false),
  };
  const charge = makePixChargeFromItem(makePaymentLinkListItem());
  if (options.chargeStatus === PixChargeStatus.EXPIRED) charge.expire();
  const cancelledListItem = {
    ...makePaymentLinkListItem(),
    status: 'CANCELLED' as const,
    cancelledAt: new Date('2026-05-15T13:00:00.000Z'),
  };
  const paymentLinkRepository = {
    findByIdAndStoreId: vi.fn(),
    findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(link),
    findListItemByIdAndStoreId: vi.fn().mockResolvedValue(cancelledListItem),
    update: vi.fn(),
  };
  const outboxWriter = { save: vi.fn() };
  const pixChargeRepository = {
    findByIdAndStoreId: vi.fn(),
    findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(charge),
    update: vi.fn(),
  };
  const unitOfWork = rollbackOnThrow({
    paymentLinkRepository,
    pixChargeRepository,
    outboxWriter,
  });
  const useCase = new CancelPaymentLinkUseCase(unitOfWork);

  return {
    useCase,
    unitOfWork,
    link,
    charge,
    paymentLinkRepository,
    pixChargeRepository,
    outboxWriter,
  };
}

/**
 * UnitOfWork de teste com rollback em throw, como o $transaction do Prisma:
 * `committed()` so vira true quando o trabalho termina sem lancar.
 */
function rollbackOnThrow(repos: Record<string, unknown>) {
  let committed = false;
  return {
    execute: vi.fn(async (work: any) => {
      const result = await work(repos);
      committed = true;
      return result;
    }),
    committed: () => committed,
  };
}

/** UnitOfWork de teste que so repassa os repositorios. */
function transaction(repos: Record<string, unknown>): any {
  return { execute: vi.fn(async (work: any) => work(repos)) };
}

/**
 * O link so aceita Pix: a linha do cartao e outra em tudo, para o teste pegar
 * quem ler a errada.
 */
function linkTerms(method: PaymentMethod) {
  return method === PaymentMethod.PIX
    ? { feePercent: 0, feeFixed: 90, releaseDays: 0 }
    : { feePercent: 10, feeFixed: 1000, releaseDays: 90 };
}

function makeStore() {
  return {
    id: 'store-1',
    name: 'Hockpay Store',
    isActive: true,
    isLiveEnabled: () => true,
    termsFor: linkTerms,
  };
}

function makePaymentLinkListItem() {
  const now = new Date('2026-05-15T12:00:00.000Z');
  return {
    id: 'link-1',
    storeId: 'store-1',
    pixChargeId: 'charge-1',
    publicToken: 'public-token',
    amount: 5000,
    currency: 'BRL',
    environment: Environment.TEST,
    title: 'Venda avulsa',
    description: null,
    internalReference: 'order-1',
    expiresAt: null,
    openedAt: null,
    cancelledAt: null,
    items: [],
    createdAt: now,
    updatedAt: now,
    checkoutUrl: 'http://localhost:3333/pay/public-token',
    status: 'ACTIVE',
    paymentId: null,
    paymentStatus: null,
    pixCharge: {
      id: 'charge-1',
      storeId: 'store-1',
      amount: 5000,
      currency: 'BRL',
      status: PixChargeStatus.OPEN,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'pix-copy-paste',
      pixTxId: 'pix-tx-id',
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    },
    failedPaymentCount: 0,
    lastPaymentId: null,
    lastPaymentStatus: null,
    lastPayment: null,
    lastFailedAt: null,
    attempts: [],
  };
}

function makePixChargeFromItem(item: any) {
  return PixCharge.reconstitute({
    id: item.pixCharge.id,
    storeId: item.pixCharge.storeId,
    amount: item.pixCharge.amount,
    currency: item.pixCharge.currency,
    status: item.pixCharge.status,
    pixQrCode: item.pixCharge.pixQrCode,
    pixCopyPaste: item.pixCharge.pixCopyPaste,
    pixTxId: item.pixCharge.pixTxId,
    expiresAt: item.pixCharge.expiresAt,
    paidAt: item.pixCharge.paidAt,
    cancelledAt: item.pixCharge.cancelledAt,
    createdAt: item.pixCharge.createdAt,
    updatedAt: item.pixCharge.updatedAt,
  });
}

function makeOpenableLinkItem(overrides: { openedAt?: Date | null; status?: string } = {}) {
  return {
    id: 'link-1',
    storeId: 'store-1',
    pixChargeId: 'charge-1',
    publicToken: 'public-token',
    amount: 5000,
    currency: 'BRL',
    environment: Environment.TEST,
    title: null,
    description: null,
    internalReference: null,
    expiresAt: null,
    openedAt: overrides.openedAt ?? null,
    cancelledAt: null,
    items: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    checkoutUrl: 'http://localhost:3333/pay/public-token',
    status: overrides.status ?? 'ACTIVE',
    paymentId: null,
    paymentStatus: null,
    pixCharge: {
      id: 'charge-1',
      storeId: 'store-1',
      amount: 5000,
      currency: 'BRL',
      status: PixChargeStatus.OPEN,
      pixQrCode: 'qr-code',
      pixCopyPaste: 'pix-copy-paste',
      pixTxId: 'pix-tx-id',
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    failedPaymentCount: 0,
    lastPaymentId: null,
    lastPaymentStatus: null,
    lastPayment: null,
    lastFailedAt: null,
  };
}
