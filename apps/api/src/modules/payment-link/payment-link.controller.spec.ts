import {
  CancelPaymentLinkUseCase,
  CreatePaymentLinkUseCase,
  Environment,
  FailPaymentLinkUseCase,
  GetPaymentLinkUseCase,
  InvalidLineItemsError,
  ListPaymentLinksUseCase,
  OpenPaymentLinkUseCase,
  PayPaymentLinkUseCase,
} from '@hockpay/core';
import { PaymentLinkController } from './payment-link.controller';

describe('PaymentLinkController', () => {
  let controller: PaymentLinkController;
  let createUseCase: { execute: jest.Mock; executeInTransaction: jest.Mock };
  let getUseCase: { execute: jest.Mock };
  let cancelUseCase: { execute: jest.Mock };
  let payUseCase: { execute: jest.Mock };
  let failUseCase: { execute: jest.Mock };

  beforeEach(() => {
    createUseCase = {
      execute: jest.fn().mockResolvedValue({
        paymentLink: { id: 'link-1' },
      }),
      executeInTransaction: jest.fn().mockResolvedValue({
        paymentLink: { id: 'link-1' },
      }),
    };
    getUseCase = {
      execute: jest.fn().mockResolvedValue({
        paymentLink: {
          id: 'link-1',
          publicToken: 'public-token',
        },
      }),
    };
    payUseCase = {
      execute: jest.fn().mockResolvedValue({
        payment: { id: 'payment-1', status: 'CONFIRMED' },
      }),
    };
    failUseCase = {
      execute: jest.fn().mockResolvedValue({
        payment: { id: 'payment-1', status: 'FAILED' },
      }),
    };
    cancelUseCase = {
      execute: jest.fn().mockResolvedValue(undefined),
    };

    controller = new PaymentLinkController(
      createUseCase as unknown as CreatePaymentLinkUseCase,
      { execute: jest.fn() } as unknown as ListPaymentLinksUseCase,
      getUseCase as unknown as GetPaymentLinkUseCase,
      cancelUseCase as unknown as CancelPaymentLinkUseCase,
      { execute: jest.fn() } as unknown as OpenPaymentLinkUseCase,
      payUseCase as unknown as PayPaymentLinkUseCase,
      failUseCase as unknown as FailPaymentLinkUseCase,
      {
        execute: jest.fn(async (input) => ({
          body: await input.operation({}),
          status: input.responseStatus,
          replayed: false,
        })),
      } as never,
    );
  });

  it('forwards amount-only payload on creation with store and environment context', async () => {
    await controller.create(
      {
        amount: 2500,
        title: 'Avulso',
      } as any,
      'store-1',
      Environment.TEST,
      {
        method: 'POST',
        path: '/payment-links',
        headers: { 'idempotency-key': 'idem-1' },
      } as any,
      { status: jest.fn(), setHeader: jest.fn() } as any,
    );

    expect(createUseCase.executeInTransaction).toHaveBeenCalledWith(
      {
        storeId: 'store-1',
        environment: Environment.TEST,
        amount: 2500,
        items: undefined,
        title: 'Avulso',
        description: undefined,
        internalReference: undefined,
        expiresAt: undefined,
      },
      expect.anything(),
    );
  });

  it('propagates itemized payment link creation as a domain error', async () => {
    createUseCase.executeInTransaction.mockRejectedValue(
      new InvalidLineItemsError(
        'Payment links do not support items; provide amount',
      ),
    );

    await expect(
      controller.create(
        {
          items: [{ productId: 'product-1', quantity: 1 }],
          title: 'Catalog order',
        } as any,
        'store-1',
        Environment.TEST,
        {
          method: 'POST',
          path: '/payment-links',
          headers: { 'idempotency-key': 'idem-1' },
        } as any,
        { status: jest.fn(), setHeader: jest.fn() } as any,
      ),
    ).rejects.toBeInstanceOf(InvalidLineItemsError);
  });

  it('scopes authenticated pay simulation by store before using the public token flow', async () => {
    const result = await controller.payAuthenticated(
      'link-1',
      'store-1',
      Environment.TEST,
      { customer: { document: '52998224725', name: 'Ana' } },
      { id: 'req-1' } as never,
    );

    expect(getUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });
    expect(payUseCase.execute).toHaveBeenCalledWith({
      publicToken: 'public-token',
      requestId: 'req-1',
      environment: Environment.TEST,
      customer: { document: '52998224725', name: 'Ana' },
    });
    expect(result).toEqual({
      payment: { id: 'payment-1', status: 'CONFIRMED' },
    });
  });

  it('scopes authenticated fail simulation by store before using the public token flow', async () => {
    const result = await controller.failAuthenticated(
      'link-1',
      'store-1',
      Environment.TEST,
      { reason: 'manual fail' },
      { id: 'req-1' } as any,
    );

    expect(getUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
    });
    expect(failUseCase.execute).toHaveBeenCalledWith({
      publicToken: 'public-token',
      requestId: 'req-1',
      environment: Environment.TEST,
      reason: 'manual fail',
    });
    expect(result).toEqual({
      payment: { id: 'payment-1', status: 'FAILED' },
    });
  });

  it('forwards JWT TEST environment so cancel cannot drop the caller context', async () => {
    await controller.cancel('link-1', 'store-1', Environment.TEST, {
      id: 'req-cancel-jwt',
    } as never);

    expect(cancelUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.TEST,
      requestId: 'req-cancel-jwt',
    });
  });

  it('forwards API key LIVE environment so cancel can mutate a LIVE link', async () => {
    await controller.cancel('link-1', 'store-1', Environment.LIVE, {
      id: 'req-cancel-key',
    } as never);

    expect(cancelUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.LIVE,
      requestId: 'req-cancel-key',
    });
  });

  it('forwards a LIVE session to the pay use case, which owns the LIVE gate', async () => {
    await controller.payAuthenticated(
      'link-1',
      'store-1',
      Environment.LIVE,
      { customer: { document: '52998224725' } },
      { id: 'req-live' } as never,
    );

    expect(getUseCase.execute).toHaveBeenCalledWith({
      storeId: 'store-1',
      paymentLinkId: 'link-1',
      environment: Environment.LIVE,
    });
    expect(payUseCase.execute).toHaveBeenCalledWith(
      expect.objectContaining({ environment: Environment.LIVE }),
    );
  });

  it('forwards a LIVE session to the fail use case, which owns the LIVE gate', async () => {
    await controller.failAuthenticated(
      'link-1',
      'store-1',
      Environment.LIVE,
      undefined,
      { id: 'req-live' } as never,
    );

    expect(failUseCase.execute).toHaveBeenCalledWith(
      expect.objectContaining({ environment: Environment.LIVE }),
    );
  });

  describe('public pay/fail', () => {
    const fullPayment = {
      id: 'payment-1',
      storeId: 'store-1',
      customerId: 'customer-1',
      amount: 2500,
      fee: 135,
      netAmount: 2365,
      currency: 'BRL',
      description: 'Avulso',
      payerName: 'Ana Souza',
      payerDocument: '52998224725',
      payerEmail: 'ana@example.com',
      status: 'CONFIRMED',
      environment: Environment.TEST,
      paymentMethod: 'PIX',
      paymentDetails: { acquirer: 'sim' },
      acquirerId: 'acq-1',
      totalRefunded: 0,
      items: [],
      failedReason: undefined,
      metadata: { internalReference: 'pedido-42', paymentLinkId: 'link-1' },
      paymentLinkId: 'link-1',
      attemptNumber: 1,
      expiresAt: new Date('2026-12-04T12:00:00Z'),
      paidAt: new Date('2026-12-04T11:00:00Z'),
      createdAt: new Date('2026-12-04T10:00:00Z'),
      updatedAt: new Date('2026-12-04T11:00:00Z'),
    };
    const privateKeys = [
      'payerName',
      'payerDocument',
      'payerEmail',
      'customerId',
      'storeId',
      'fee',
      'netAmount',
      'metadata',
      'paymentDetails',
      'acquirerId',
      'paymentLinkId',
    ];

    it('pays only TEST links and answers with the public payment view', async () => {
      payUseCase.execute.mockResolvedValue({ payment: fullPayment });

      const result = await controller.payPublic(
        'public-token',
        { customer: { document: '52998224725' } },
        { id: 'req-public' } as never,
      );

      expect(payUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({ environment: Environment.TEST }),
      );
      expect(result.payment).toMatchObject({
        id: 'payment-1',
        amount: 2500,
        status: 'CONFIRMED',
      });
      for (const key of privateKeys) {
        expect(result.payment).not.toHaveProperty(key);
      }
    });

    it('fails only TEST links and answers with the public payment view', async () => {
      failUseCase.execute.mockResolvedValue({
        payment: { ...fullPayment, status: 'FAILED' },
      });

      const result = await controller.failPublic('public-token', {
        id: 'req-public',
      } as never);

      expect(failUseCase.execute).toHaveBeenCalledWith(
        expect.objectContaining({ environment: Environment.TEST }),
      );
      for (const key of privateKeys) {
        expect(result.payment).not.toHaveProperty(key);
      }
    });
  });
});
