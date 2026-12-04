import { Prisma } from '@hockpay/database';
import { mapPrismaError } from './prisma-exception.filter';

describe('mapPrismaError', () => {
  it('maps Payment externalId unique races to EXTERNAL_ID_ALREADY_EXISTS', () => {
    const mapped = mapPrismaError({
      code: 'P2002',
      meta: {
        modelName: 'Payment',
        target: ['storeId', 'environment', 'externalId'],
      },
    } as unknown as Prisma.PrismaClientKnownRequestError);

    expect(mapped).toEqual(
      expect.objectContaining({
        code: 'EXTERNAL_ID_ALREADY_EXISTS',
      }),
    );
  });

  it('maps IdempotencyKey unique races to IDEMPOTENCY_KEY_CONFLICT', () => {
    const mapped = mapPrismaError({
      code: 'P2002',
      meta: {
        modelName: 'IdempotencyKey',
        target: ['key', 'storeId', 'environment'],
      },
    } as unknown as Prisma.PrismaClientKnownRequestError);

    expect(mapped).toEqual({
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      message: 'Idempotency key was already used with a different request',
    });
  });

  it('maps Product externalId unique races to PRODUCT_EXTERNAL_ID_ALREADY_EXISTS', () => {
    const mapped = mapPrismaError({
      code: 'P2002',
      meta: {
        modelName: 'Product',
        target: ['storeId', 'environment', 'externalId'],
      },
    } as unknown as Prisma.PrismaClientKnownRequestError);

    expect(mapped).toEqual(
      expect.objectContaining({ code: 'PRODUCT_EXTERNAL_ID_ALREADY_EXISTS' }),
    );
  });

  it('maps a concurrent Customer creation to a retryable TRANSACTION_CONFLICT', () => {
    expect(
      mapPrismaError({
        code: 'P2002',
        meta: { modelName: 'Customer', target: ['storeId', 'document'] },
      } as unknown as Prisma.PrismaClientKnownRequestError),
    ).toEqual(expect.objectContaining({ code: 'TRANSACTION_CONFLICT' }));
  });

  it.each(['P2028', 'P2034'])(
    'maps %s (transaction timeout or write conflict) to TRANSACTION_CONFLICT',
    (code) => {
      expect(
        mapPrismaError({
          code,
        } as unknown as Prisma.PrismaClientKnownRequestError),
      ).toEqual(expect.objectContaining({ code: 'TRANSACTION_CONFLICT' }));
    },
  );

  it('does not map unknown unique constraints', () => {
    expect(
      mapPrismaError({
        code: 'P2002',
        meta: { modelName: 'Merchant', target: ['email'] },
      } as unknown as Prisma.PrismaClientKnownRequestError),
    ).toBeNull();
  });
});
