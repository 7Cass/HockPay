import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Payment } from './payment.entity';
import { InternalInvariantError } from '../errors/internal-invariant.error';

describe('Payment.expectedReleaseAt', () => {
  beforeEach(() => {
    // Monday 28/12 10:00 in Brasilia.
    vi.useFakeTimers({ now: new Date('2026-12-28T13:00:00.000Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function pendingPayment(releaseDays = 2): Payment {
    return Payment.create({
      storeId: 'store-1',
      amount: 10_000,
      fee: 165,
      netAmount: 9_835,
      releaseDays,
    });
  }

  it('is absent until the confirmation sets it', () => {
    const payment = pendingPayment();
    expect(payment.expectedReleaseAt).toBeUndefined();
    expect(payment.toObject().expectedReleaseAt).toBeUndefined();

    payment.confirm();

    expect(payment.toObject().expectedReleaseAt).toEqual(new Date('2026-12-30T03:00:00.000Z'));
  });

  it('is the confirmation itself with 0 days', () => {
    const payment = pendingPayment(0);
    payment.confirm();

    expect(payment.expectedReleaseAt).toEqual(payment.paidAt);
  });

  it('does not move with a partial refund, a Disputa or the release', () => {
    const payment = pendingPayment();
    payment.confirm();
    const expected = payment.expectedReleaseAt;
    vi.setSystemTime(new Date('2026-12-29T13:00:00.000Z'));

    payment.addRefund(3_000);
    payment.attachDispute({ id: 'd-1', status: 'OPEN', reason: 'fraudulent', amount: 7_000 });
    payment.release();

    expect(payment.expectedReleaseAt).toEqual(expected);
    expect(payment.releasedAt).toEqual(new Date('2026-12-29T13:00:00.000Z'));
  });

  it('never appears on a payment that failed or expired', () => {
    const failed = pendingPayment();
    failed.fail('simulated');
    const expired = pendingPayment();
    expired.expire();

    expect(failed.expectedReleaseAt).toBeUndefined();
    expect(expired.expectedReleaseAt).toBeUndefined();
  });

  it('keeps releaseDays out of the object that the API and the events send', () => {
    expect(pendingPayment().toObject()).not.toHaveProperty('releaseDays');
  });

  it('refuses to confirm without releaseDays instead of confirming with no date', () => {
    const payment = pendingPayment();
    const stored = Payment.reconstitute({ ...payment.toObject(), releaseDays: null });

    expect(() => stored.confirm()).toThrow(InternalInvariantError);
    expect(stored.isPending()).toBe(true);
  });
});
