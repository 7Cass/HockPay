import { describe, expect, it, vi } from 'vitest';
import { CreateCheckoutSessionUseCase } from './create-checkout-session.use-case';
import { CustomerCollectionMode } from '../../domain/entities/checkout-session.entity';
import { InvalidPaymentAmountError } from '../../domain/errors/invalid-payment-amount.error';

function makeUseCase(
  onSave: (session: unknown) => void,
  fees: { feePercent?: number; feeFixed?: number } = {},
) {
  return new CreateCheckoutSessionUseCase(
    {
      execute: async (work: any) =>
        work({
          storeRepository: {
            findById: vi.fn().mockResolvedValue({
              id: 'store-1',
              isActive: true,
              isLiveEnabled: () => true,
              ...fees,
            }),
          },
          productRepository: {},
          checkoutSessionRepository: {
            save: vi.fn(async (session: unknown) => {
              onSave(session);
            }),
          },
        }),
    },
    {
      generateBase64: vi.fn().mockReturnValue('checkout-token'),
    } as any,
    'http://localhost:3333',
  );
}

describe('CreateCheckoutSessionUseCase', () => {
  it('refuses a session whose amount does not cover the store fee', async () => {
    const onSave = vi.fn();
    const useCase = makeUseCase(onSave, { feePercent: 1.5, feeFixed: 15 });

    await expect(useCase.execute({ storeId: 'store-1', amount: 10 })).rejects.toBeInstanceOf(
      InvalidPaymentAmountError,
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it('defaults the customer collection mode to IDENTIFIED', async () => {
    let savedSession: any;
    const useCase = makeUseCase((session) => {
      savedSession = session;
    });

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 7990,
      description: 'Produto',
    });

    expect(savedSession.customerCollectionMode).toBe(CustomerCollectionMode.IDENTIFIED);
    expect(result.customerCollectionMode).toBe(CustomerCollectionMode.IDENTIFIED);
  });

  it('persists an explicit guest mode when provided', async () => {
    let savedSession: any;
    const useCase = makeUseCase((session) => {
      savedSession = session;
    });

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 7990,
      customerCollectionMode: CustomerCollectionMode.GUEST,
    });

    expect(savedSession.customerCollectionMode).toBe(CustomerCollectionMode.GUEST);
    expect(result.customerCollectionMode).toBe(CustomerCollectionMode.GUEST);
  });

  it('persists and returns the prefilled customer data', async () => {
    let savedSession: any;
    const useCase = makeUseCase((session) => {
      savedSession = session;
    });

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 7990,
      prefillCustomer: {
        externalId: 'cust_123',
        document: '52998224725',
        name: 'Joao',
        email: 'joao@example.com',
      },
    });

    expect(savedSession.prefillCustomer).toEqual({
      externalId: 'cust_123',
      document: '52998224725',
      name: 'Joao',
      email: 'joao@example.com',
    });
    expect(result.prefillCustomer).toEqual({
      externalId: 'cust_123',
      document: '52998224725',
      name: 'Joao',
      email: 'joao@example.com',
    });
  });

  it('sem paymentMethods, a sessao aceita so Pix', async () => {
    let savedSession: any;
    const useCase = makeUseCase((session) => {
      savedSession = session;
    });

    const result = await useCase.execute({ storeId: 'store-1', amount: 7990 });

    expect(savedSession.paymentMethods).toEqual(['PIX']);
    expect(result.paymentMethods).toEqual(['PIX']);
  });

  it('aceita Pix e cartao quando o integrador declara os dois', async () => {
    let savedSession: any;
    const useCase = makeUseCase((session) => {
      savedSession = session;
    });

    const result = await useCase.execute({
      storeId: 'store-1',
      amount: 7990,
      paymentMethods: ['CREDIT_CARD', 'PIX'],
    });

    expect(savedSession.paymentMethods).toEqual(['PIX', 'CREDIT_CARD']);
    expect(result.paymentMethods).toEqual(['PIX', 'CREDIT_CARD']);
  });

  it.each([[[]], [['BOLETO']], [['PIX', 'DEBIT_CARD']], [['pix']]])(
    'recusa paymentMethods %j, que nao e um subconjunto nao vazio de PIX e CREDIT_CARD',
    async (paymentMethods) => {
      const onSave = vi.fn();
      const useCase = makeUseCase(onSave);

      await expect(
        useCase.execute({ storeId: 'store-1', amount: 7990, paymentMethods }),
      ).rejects.toMatchObject({ code: 'INVALID_CHECKOUT_PAYMENT_METHODS' });
      expect(onSave).not.toHaveBeenCalled();
    },
  );
});
