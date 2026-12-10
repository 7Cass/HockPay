import { describe, expect, it } from 'vitest';
import { toPublicPayment } from './public-payment-view';
import { PixChargeStatus } from '../../domain/entities/pix-charge.entity';
import { PaymentMethod } from '../../domain/entities/payment.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { CardBrand } from '../../domain/enums/card-brand.enum';
import { expectPublicPayment, makeFullPayment } from './public-payment-view.test-support';

describe('toPublicPayment', () => {
  it('keeps only what the public checkout reads', () => {
    const view = toPublicPayment(makeFullPayment());

    expect(Object.keys(view).sort()).toEqual(
      [
        'id',
        'amount',
        'currency',
        'description',
        'items',
        'status',
        'environment',
        'paymentMethod',
        'pixCharge',
        'expiresAt',
        'paidAt',
        'createdAt',
      ].sort(),
    );
    expect(view.pixCharge).toMatchObject({
      id: 'charge-1',
      status: PixChargeStatus.PAID,
      pixQrCode: 'qr',
      pixCopyPaste: 'copy',
      pixTxId: 'tx',
    });
    expect(view.items[0]).toMatchObject({ name: 'Camiseta', totalPrice: 5000 });
    expect(view.paymentMethod).toBe('PIX');
    expectPublicPayment(view);
  });

  it('no cartao recusado mostra o metodo, o cartao resumido e o codigo da Recusa', () => {
    const view = toPublicPayment(
      makeFullPayment({
        status: PaymentStatus.FAILED,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        pixCharge: undefined,
        pixChargeId: undefined,
        expiresAt: undefined,
        paidAt: undefined,
        card: { brand: CardBrand.VISA, last4: '9995', expMonth: 12, expYear: 2030 },
        failedReason: 'insufficient_funds',
        failedAt: new Date('2026-12-04T10:00:00Z'),
        checkoutSessionId: 'session-1',
      }),
    );

    expect(view).toMatchObject({
      paymentMethod: 'CREDIT_CARD',
      card: { brand: 'VISA', last4: '9995', expMonth: 12, expYear: 2030 },
      declineReason: 'insufficient_funds',
    });
    expectPublicPayment(view);
  });

  it('o failedReason do Pix e texto do lojista e nao vira declineReason', () => {
    const view = toPublicPayment(
      makeFullPayment({ status: PaymentStatus.FAILED, failedReason: 'insufficient_funds' }),
    );

    expect(view.declineReason).toBeUndefined();
    expect(view.card).toBeUndefined();
  });
});
