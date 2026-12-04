import { describe, expect, it } from 'vitest';
import { toPublicPayment } from './public-payment-view';
import { PixChargeStatus } from '../../domain/entities/pix-charge.entity';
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
    expectPublicPayment(view);
  });
});
