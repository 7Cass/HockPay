import { Payment } from '../../domain/entities/payment.entity';
import { Refund } from '../../domain/entities/refund.entity';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { Environment } from '../../domain/value-objects/environment.vo';
import type { NextReleaseReader } from './next-release';

// Apoio de teste da proxima Liberacao (nao entra no build: o tsup parte do
// index.ts e nada de producao importa este arquivo).

/** Um pagamento da loja `store-1` de R$ 100,00 com R$ 1,19 de taxa. */
export function releasingPayment(
  overrides: {
    id?: string;
    storeId?: string;
    environment?: Environment;
    status?: PaymentStatus;
    expectedReleaseAt?: string;
  } = {},
): Payment {
  const { expectedReleaseAt, ...rest } = overrides;
  return Payment.reconstitute({
    id: 'payment-1',
    storeId: 'store-1',
    amount: 10_000,
    fee: 119,
    netAmount: 9_881,
    currency: 'BRL',
    status: PaymentStatus.CONFIRMED,
    environment: Environment.TEST,
    ...rest,
    expectedReleaseAt: expectedReleaseAt ? new Date(expectedReleaseAt) : undefined,
    createdAt: new Date('2026-12-28T13:00:00.000Z'),
    updatedAt: new Date('2026-12-28T13:00:00.000Z'),
  });
}

/** Le os pagamentos em memoria com os mesmos filtros do repositorio. */
export function inMemoryReleases(payments: Payment[], refunds: Refund[] = []): NextReleaseReader {
  const releasing = (storeId: string, environment: Environment) =>
    payments
      .filter(
        (payment) =>
          payment.storeId === storeId &&
          payment.environment === environment &&
          payment.isConfirmed() &&
          payment.expectedReleaseAt !== undefined,
      )
      .sort((a, b) => a.expectedReleaseAt!.getTime() - b.expectedReleaseAt!.getTime());

  return {
    findEarliestExpectedRelease: async (storeId, environment) =>
      releasing(storeId, environment)[0]?.expectedReleaseAt ?? null,

    sumConfirmedReleasingBefore: async (storeId, environment, before) => {
      const found = releasing(storeId, environment).filter(
        (payment) => payment.expectedReleaseAt! < before,
      );
      if (found.length === 0) return null;

      const refunded = refunds.filter(
        (refund) =>
          refund.isProcessed() && found.some((payment) => payment.id === refund.paymentId),
      );
      return {
        earliest: found[0].expectedReleaseAt!,
        amount: sum(found, (payment) => payment.amount),
        fee: sum(found, (payment) => payment.fee),
        refundedAmount: sum(refunded, (refund) => refund.amount),
        refundedFee: sum(refunded, (refund) => refund.feeRefunded),
      };
    },
  };
}

function sum<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((total, item) => total + value(item), 0);
}
