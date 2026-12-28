import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GetAccountUseCase } from './get-account.use-case';
import { Account } from '../../domain/entities/account.entity';
import { Payment } from '../../domain/entities/payment.entity';
import { Refund } from '../../domain/entities/refund.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { AccountNotFoundError } from '../../domain/errors/account-not-found.error';
import { Environment } from '../../domain/value-objects/environment.vo';
import { inMemoryReleases, releasingPayment } from '../services/next-release.test-support';

/** Segunda 28/12, 10h em Brasilia. */
const NOW = '2026-12-28T10:00:00.000-03:00';

function balanceOf(payments: Payment[], refunds: Refund[] = []) {
  const accountRepository = {
    findByStoreIdAndEnvironment: vi.fn(async (storeId: string, environment: Environment) =>
      storeId === 'store-1' ? Account.create({ storeId, environment }) : null,
    ),
  };
  const useCase = new GetAccountUseCase(
    accountRepository as never,
    inMemoryReleases(payments, refunds) as never,
  );
  return (environment = Environment.TEST, storeId = 'store-1') =>
    useCase.execute({ storeId, environment });
}

function processedRefund(paymentId: string, amount: number, feeRefunded: number): Refund {
  const refund = Refund.create({ paymentId, amount, feeRefunded });
  refund.process();
  return refund;
}

describe('GetAccountUseCase', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers the balance of the store and the environment asked', async () => {
    const result = await balanceOf([])(Environment.LIVE);

    expect(result.account).toMatchObject({ storeId: 'store-1', environment: Environment.LIVE });
  });

  it('refuses a store without an account', async () => {
    await expect(balanceOf([])(Environment.TEST, 'store-2')).rejects.toThrow(AccountNotFoundError);
  });

  describe('nextRelease', () => {
    it('sums what falls on the earliest day in Brasilia, and leaves the next days out', async () => {
      const read = balanceOf([
        releasingPayment({ id: 'later', expectedReleaseAt: '2026-12-31T00:00:00.000-03:00' }),
        // 23:59 de 30/12 em Brasilia, que em UTC ja e 31/12.
        releasingPayment({ id: 'same-day', expectedReleaseAt: '2026-12-30T23:59:59.999-03:00' }),
        releasingPayment({ id: 'first', expectedReleaseAt: '2026-12-30T00:00:00.000-03:00' }),
      ]);

      expect((await read()).nextRelease).toEqual({
        at: new Date('2026-12-30T00:00:00.000-03:00'),
        amount: 2 * 9_881,
      });
    });

    it('takes a partial refund off, with the fee it gave back', async () => {
      const read = balanceOf(
        [
          releasingPayment({ id: 'refunded', expectedReleaseAt: '2026-12-30T00:00:00.000-03:00' }),
          releasingPayment({ id: 'whole', expectedReleaseAt: '2026-12-30T00:00:00.000-03:00' }),
        ],
        [
          processedRefund('refunded', 4_000, 47),
          processedRefund('refunded', 1_000, 11),
          // Ainda nao processado: nao saiu dinheiro nenhum.
          Refund.create({ paymentId: 'whole', amount: 10_000, feeRefunded: 119 }),
        ],
      );

      // 10.000 - 5.000 menos a taxa que sobrou, 119 - 58, e mais o outro inteiro.
      expect((await read()).nextRelease?.amount).toBe(5_000 - 61 + 9_881);
    });

    it('counts an overdue date as today: the overdue ones add up with those of today', async () => {
      const read = balanceOf([
        releasingPayment({ id: 'overdue', expectedReleaseAt: '2026-12-26T00:00:00.000-03:00' }),
        releasingPayment({ id: 'yesterday', expectedReleaseAt: '2026-12-27T00:00:00.000-03:00' }),
        releasingPayment({ id: 'later-today', expectedReleaseAt: '2026-12-28T18:00:00.000-03:00' }),
        releasingPayment({ id: 'tomorrow', expectedReleaseAt: '2026-12-29T00:00:00.000-03:00' }),
      ]);

      expect((await read()).nextRelease).toEqual({
        at: new Date('2026-12-26T00:00:00.000-03:00'),
        amount: 3 * 9_881,
      });
    });

    it('is still today in Brasilia when it is already tomorrow in UTC', async () => {
      vi.setSystemTime(new Date('2026-12-28T22:00:00.000-03:00'));
      const read = balanceOf([
        releasingPayment({ id: 'overdue', expectedReleaseAt: '2026-12-28T00:00:00.000-03:00' }),
        releasingPayment({ id: 'tomorrow', expectedReleaseAt: '2026-12-29T00:00:00.000-03:00' }),
      ]);

      expect((await read()).nextRelease?.amount).toBe(9_881);
    });

    it('is null with nothing confirmed to release', async () => {
      const at = '2026-12-30T00:00:00.000-03:00';
      const read = balanceOf([
        releasingPayment({ id: 'pending', status: PaymentStatus.PENDING }),
        releasingPayment({
          id: 'released',
          status: PaymentStatus.RELEASED,
          expectedReleaseAt: at,
        }),
        releasingPayment({
          id: 'refunded',
          status: PaymentStatus.REFUNDED,
          expectedReleaseAt: at,
        }),
      ]);

      expect((await read()).nextRelease).toBeNull();
    });

    it('never mixes TEST and LIVE, nor another store', async () => {
      const read = balanceOf([
        releasingPayment({ id: 'test', expectedReleaseAt: '2026-12-30T00:00:00.000-03:00' }),
        releasingPayment({
          id: 'live',
          environment: Environment.LIVE,
          expectedReleaseAt: '2026-12-31T00:00:00.000-03:00',
        }),
        releasingPayment({
          id: 'other-store',
          storeId: 'store-2',
          expectedReleaseAt: '2026-12-29T00:00:00.000-03:00',
        }),
      ]);

      expect((await read(Environment.TEST)).nextRelease).toEqual({
        at: new Date('2026-12-30T00:00:00.000-03:00'),
        amount: 9_881,
      });
      expect((await read(Environment.LIVE)).nextRelease).toEqual({
        at: new Date('2026-12-31T00:00:00.000-03:00'),
        amount: 9_881,
      });
    });
  });
});
