import { expect } from 'vitest';
import { PaymentObject, PaymentMethod } from '../../domain/entities/payment.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { Environment } from '../../domain/value-objects/environment.vo';

// Apoio de teste da projecao publica de pagamento (nao entra no build: o
// tsup parte do index.ts e nada de producao importa este arquivo).

export const PRIVATE_PAYMENT_KEYS = [
  'storeId',
  'customerId',
  'externalId',
  'pixChargeId',
  'fee',
  'netAmount',
  'payerName',
  'payerDocument',
  'payerEmail',
  'paymentDetails',
  'acquirerId',
  'totalRefunded',
  'expectedReleaseAt',
  'releasedAt',
  'failedReason',
  'failedAt',
  'checkoutSessionId',
  'metadata',
  'updatedAt',
  'paymentLinkId',
  'paymentOrigin',
  'attemptNumber',
] as const;

export function makeFullPayment(overrides: Partial<PaymentObject> = {}): PaymentObject {
  return {
    id: 'payment-1',
    storeId: 'store-1',
    customerId: 'customer-1',
    pixChargeId: 'charge-1',
    externalId: 'order-1',
    amount: 5000,
    fee: 90,
    netAmount: 4910,
    currency: 'BRL',
    description: 'Pedido',
    payerName: 'Ana Souza',
    payerDocument: '52998224725',
    payerEmail: 'ana@example.com',
    status: PaymentStatus.CONFIRMED,
    environment: Environment.TEST,
    paymentMethod: PaymentMethod.PIX,
    paymentDetails: { acquirer: 'sim' },
    acquirerId: 'acq-1',
    totalRefunded: 0,
    pixCharge: {
      id: 'charge-1',
      storeId: 'store-1',
      amount: 5000,
      currency: 'BRL',
      status: PixChargeStatus.PAID,
      pixQrCode: 'qr',
      pixCopyPaste: 'copy',
      pixTxId: 'tx',
      expiresAt: new Date('2026-12-04T12:00:00Z'),
      createdAt: new Date('2026-12-04T10:00:00Z'),
      updatedAt: new Date('2026-12-04T11:00:00Z'),
    },
    items: [
      {
        id: 'item-1',
        productId: 'product-1',
        productExternalId: 'sku-1',
        name: 'Camiseta',
        quantity: 1,
        unitPrice: 5000,
        totalPrice: 5000,
        metadata: { cost: 1200 },
      },
    ],
    expiresAt: new Date('2026-12-04T12:00:00Z'),
    paidAt: new Date('2026-12-04T11:00:00Z'),
    expectedReleaseAt: new Date('2026-12-05T03:00:00Z'),
    releasedAt: new Date('2026-12-05T11:00:00Z'),
    failedReason: 'motivo interno',
    metadata: { origin: 'payment_link', internalReference: 'pedido-42' },
    createdAt: new Date('2026-12-04T10:00:00Z'),
    updatedAt: new Date('2026-12-04T11:00:00Z'),
    ...overrides,
  };
}

export function expectPublicPayment(payment: unknown): void {
  expect(payment).toBeDefined();
  for (const key of PRIVATE_PAYMENT_KEYS) {
    expect(payment).not.toHaveProperty(key);
  }
  const { pixCharge, items } = payment as {
    pixCharge?: Record<string, unknown>;
    items?: Record<string, unknown>[];
  };
  if (pixCharge) expect(pixCharge).not.toHaveProperty('storeId');
  for (const item of items ?? []) {
    expect(item).not.toHaveProperty('productId');
    expect(item).not.toHaveProperty('productExternalId');
    expect(item).not.toHaveProperty('metadata');
  }
}
