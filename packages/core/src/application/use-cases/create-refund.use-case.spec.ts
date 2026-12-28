import { describe, expect, it, vi } from 'vitest';
import { CreateRefundUseCase, refundFeeShare } from './create-refund.use-case';
import { ReleasePaymentUseCase } from './release-payment.use-case';
import { Payment } from '../../domain/entities/payment.entity';
import { Account } from '../../domain/entities/account.entity';
import { Store } from '../../domain/entities/store.entity';
import { StoreLiveStatus } from '../../domain/value-objects/store-live-status.vo';
import { PaymentStatus } from '../../domain/enums/payment-status.enum';
import { Refund, RefundStatus } from '../../domain/entities/refund.entity';
import { TransactionType } from '../../domain/entities/transaction.entity';
import { Environment } from '../../domain/value-objects/environment.vo';
import { LiveEnvironmentNotAllowedError } from '../../domain/errors/live-environment-not-allowed.error';
import { sameTerms } from '../../domain/value-objects/commercial-terms.test-support';

describe('CreateRefundUseCase', () => {
  function createConfirmedPayment(): Payment {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 10_000,
      fee: 1_000,
      netAmount: 9_000,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
    });
    payment.confirm();
    return payment;
  }

  function createAccount(): Account {
    return Account.reconstitute({
      id: 'account-1',
      storeId: 'store-1',
      environment: Environment.TEST,
      available: 0,
      pending: 9_000,
      blocked: 0,
      currency: 'BRL',
      updatedAt: new Date(),
    });
  }

  function createLiveAccount(): Account {
    return Account.reconstitute({
      id: 'account-live-1',
      storeId: 'store-1',
      environment: Environment.LIVE,
      available: 0,
      pending: 9_000,
      blocked: 0,
      currency: 'BRL',
      updatedAt: new Date(),
    });
  }

  // Uma loja habilitada, porque estornar em LIVE agora pergunta a ela. O stub
  // vazio de antes bastava enquanto o estorno nao lia loja nenhuma; desde o
  // gate da saida de dinheiro, ele e uma loja que nao existe.
  function createStore(liveStatus = StoreLiveStatus.APPROVED): Store {
    return Store.reconstitute({
      id: 'store-1',
      merchantId: 'merchant-1',
      name: 'Store',
      slug: 'store',
      isActive: true,
      liveStatus,
      commercialTerms: sameTerms({ feePercent: 1.5, feeFixed: 15, releaseDays: 1 }),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  function createUseCase(
    payment: Payment,
    account: Account | null = createAccount(),
    liveAccount: Account | null = createLiveAccount(),
    store: Store = createStore(),
  ) {
    const savedRefunds: Refund[] = [];
    const repos = {
      paymentRepository: {
        findByIdAndStoreIdForUpdate: vi.fn().mockResolvedValue(payment),
        findByPixChargeIdAndStoreId: vi.fn(async () => [payment]),
        update: vi.fn(),
      },
      // Os estornos gravados voltam na leitura seguinte, como no banco: a taxa
      // de um estorno depende da que os anteriores ja devolveram.
      refundRepository: {
        save: vi.fn(async (refund: Refund) => {
          savedRefunds.push(refund);
        }),
        findByPaymentId: vi.fn(async () => [...savedRefunds]),
      },
      // Sem Disputa: a regra do estorno em Disputa esta em dispute.use-case.spec.
      disputeRepository: { findByPaymentId: vi.fn(async () => null) },
      accountRepository: {
        // Duas contas, uma por ambiente. A conta devolvida depende do ambiente
        // pedido, entao um estorno que lesse o ledger errado apareceria aqui.
        findByStoreIdAndEnvironmentForUpdate: vi.fn(
          async (_storeId: string, environment: Environment) =>
            environment === Environment.LIVE ? liveAccount : account,
        ),
        update: vi.fn(),
      },
      transactionRepository: {
        save: vi.fn(),
      },
      bankAccountRepository: {},
      outboxWriter: {
        save: vi.fn(),
      },
      receiptRepository: {},
      storeRepository: { findById: vi.fn(async () => store) },
      customerRepository: {},
    };

    const unitOfWork = {
      execute: vi.fn(async (work: any) => work(repos)),
    };

    return {
      useCase: new CreateRefundUseCase(unitOfWork),
      repos,
      account,
      liveAccount,
      store,
      unitOfWork,
    };
  }

  it('deducts the proportional net amount from pending for a partial CONFIRMED refund', async () => {
    const payment = createConfirmedPayment();
    const { useCase, repos, account } = createUseCase(payment);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      amount: 2_500,
      reason: 'customer request',
    });

    expect(result.refund.status).toBe(RefundStatus.PROCESSED);
    expect(result.refund.feeRefunded).toBe(250);
    expect(result.refund.processedAt).toBeInstanceOf(Date);
    expect(result.payment.totalRefunded).toBe(2_500);
    expect(result.payment.status).toBe(PaymentStatus.CONFIRMED);
    expect(account?.pending).toBe(6_750);
    expect(account?.available).toBe(0);

    const transaction = repos.transactionRepository.save.mock.calls[0][0];
    expect(transaction.type).toBe(TransactionType.REFUND_DEDUCTED);
    expect(transaction.amount).toBe(2_500);
    expect(transaction.fee).toBe(250);
    expect(transaction.netAmount).toBe(2_250);
    expect(transaction.balanceAfter).toBe(6_750);
    expect(repos.refundRepository.save).toHaveBeenCalledTimes(1);
    expect(repos.paymentRepository.findByIdAndStoreIdForUpdate).toHaveBeenCalledWith(
      payment.id,
      'store-1',
    );
    expect(repos.accountRepository.findByStoreIdAndEnvironmentForUpdate).toHaveBeenCalledWith(
      'store-1',
      Environment.TEST,
    );
    expect(repos.accountRepository.update).toHaveBeenCalledWith(account);
    expect(repos.outboxWriter.save).toHaveBeenCalledTimes(1);
  });

  it('deducts the proportional net amount from available for a partial RELEASED refund', async () => {
    const payment = createConfirmedPayment();
    payment.release();
    const account = Account.reconstitute({
      id: 'account-1',
      storeId: 'store-1',
      environment: Environment.TEST,
      available: 9_000,
      pending: 0,
      blocked: 0,
      currency: 'BRL',
      updatedAt: new Date(),
    });
    const { useCase, repos } = createUseCase(payment, account);

    await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      amount: 2_500,
    });

    expect(account.available).toBe(6_750);
    expect(account.pending).toBe(0);
    const transaction = repos.transactionRepository.save.mock.calls[0][0];
    expect(transaction.netAmount).toBe(2_250);
    expect(transaction.balanceAfter).toBe(6_750);
  });

  it('marks the payment as REFUNDED for a full refund', async () => {
    const payment = createConfirmedPayment();
    const { useCase } = createUseCase(payment);

    const result = await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      amount: 10_000,
    });

    expect(result.payment.status).toBe(PaymentStatus.REFUNDED);
    expect(result.payment.totalRefunded).toBe(10_000);
  });

  it('rejects an amount greater than the remaining refundable amount without persisting state', async () => {
    const payment = createConfirmedPayment();
    payment.addRefund(8_000);
    const { useCase, repos } = createUseCase(payment);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: payment.id,
        amount: 2_001,
      }),
    ).rejects.toThrow('Refund amount exceeds remaining refundable amount');

    expect(repos.refundRepository.save).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.accountRepository.update).not.toHaveBeenCalled();
    expect(repos.transactionRepository.save).not.toHaveBeenCalled();
    expect(repos.outboxWriter.save).not.toHaveBeenCalled();
    expect(payment.totalRefunded).toBe(8_000);
  });

  it('fails inside the unit of work when the account is missing', async () => {
    const payment = createConfirmedPayment();
    const { useCase, repos, unitOfWork } = createUseCase(payment, null);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: payment.id,
        amount: 2_500,
      }),
    ).rejects.toThrow('Account not found');

    expect(unitOfWork.execute).toHaveBeenCalledTimes(1);
    expect(repos.refundRepository.save).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.transactionRepository.save).not.toHaveBeenCalled();
  });

  it('refuses a TEST caller refunding a LIVE payment without touching the ledger', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 10_000,
      fee: 1_000,
      netAmount: 9_000,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.LIVE,
    });
    payment.confirm();
    const { useCase, repos, account } = createUseCase(payment);

    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: payment.id,
        amount: 2_500,
        callerEnvironment: Environment.TEST,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(account?.pending).toBe(9_000);
    expect(repos.refundRepository.save).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.accountRepository.update).not.toHaveBeenCalled();
  });

  it('refunds a LIVE payment out of the LIVE ledger, without touching TEST', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      amount: 10_000,
      fee: 1_000,
      netAmount: 9_000,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
      environment: Environment.LIVE,
    });
    payment.confirm();
    const { useCase, repos, account, liveAccount } = createUseCase(payment);

    // Uma sessao LIVE estornando um pagamento LIVE. Antes do seletor isto era
    // inalcancavel: o guard escrevia TEST, e o estorno morria na porta.
    await useCase.execute({
      storeId: 'store-1',
      paymentId: payment.id,
      amount: 2_500,
      callerEnvironment: Environment.LIVE,
    });

    expect(repos.accountRepository.findByStoreIdAndEnvironmentForUpdate).toHaveBeenCalledWith(
      'store-1',
      Environment.LIVE,
    );

    // O debito saiu do ledger LIVE, e o TEST nao se mexeu.
    expect(liveAccount?.pending).toBe(6_750);
    expect(account?.pending).toBe(9_000);
    expect(repos.accountRepository.update).toHaveBeenCalledWith(liveAccount);
    expect(repos.accountRepository.update).not.toHaveBeenCalledWith(account);
  });
  it('refuses a LIVE caller refunding a TEST payment without touching the ledger', async () => {
    const payment = createConfirmedPayment();
    const { useCase, repos, account, liveAccount } = createUseCase(payment);

    // O isolamento vale nos dois sentidos: uma sessao LIVE nao debita o ledger
    // TEST, nem com o paymentId certo.
    await expect(
      useCase.execute({
        storeId: 'store-1',
        paymentId: payment.id,
        amount: 2_500,
        callerEnvironment: Environment.LIVE,
      }),
    ).rejects.toBeInstanceOf(LiveEnvironmentNotAllowedError);

    expect(account?.pending).toBe(9_000);
    expect(liveAccount?.pending).toBe(9_000);
    expect(repos.refundRepository.save).not.toHaveBeenCalled();
    expect(repos.paymentRepository.update).not.toHaveBeenCalled();
    expect(repos.accountRepository.update).not.toHaveBeenCalled();
  });

  it('sends payment.refunded with the attempt context the catalog publishes', async () => {
    const payment = Payment.create({
      storeId: 'store-1',
      pixChargeId: 'charge-1',
      amount: 10_000,
      fee: 1_000,
      netAmount: 9_000,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
    });
    payment.confirm();
    const earlierAttempt = Payment.create({
      storeId: 'store-1',
      pixChargeId: 'charge-1',
      amount: 10_000,
      fee: 1_000,
      netAmount: 9_000,
      releaseDays: 30,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const { useCase, repos } = createUseCase(payment);
    repos.paymentRepository.findByPixChargeIdAndStoreId.mockResolvedValue([
      Payment.reconstitute({ ...earlierAttempt.toObject(), createdAt: new Date(0) }),
      payment,
    ]);

    await useCase.execute({ storeId: 'store-1', paymentId: payment.id, amount: 2_500 });

    const refunded = repos.outboxWriter.save.mock.calls[0][0];
    expect(refunded.eventType).toBe('payment.refunded');
    expect(refunded.payload).toMatchObject({
      attemptNumber: 2,
      attemptCount: 2,
      isLatestAttempt: true,
    });
  });

  describe('fee share across partial refunds', () => {
    function payment(amount: number, fee: number): Payment {
      const created = Payment.create({
        storeId: 'store-1',
        amount,
        fee,
        netAmount: amount - fee,
        releaseDays: 30,
        expiresAt: new Date(Date.now() + 60_000),
      });
      created.confirm();
      return created;
    }

    function pendingAccount(pending: number): Account {
      return Account.reconstitute({
        id: 'account-1',
        storeId: 'store-1',
        available: 0,
        pending,
        blocked: 0,
        currency: 'BRL',
        environment: Environment.TEST,
        updatedAt: new Date(),
      });
    }

    async function refundInSteps(amount: number, fee: number, steps: number[]) {
      const confirmed = payment(amount, fee);
      const account = pendingAccount(amount - fee);
      const fixture = createUseCase(confirmed, account);
      const fees: number[] = [];
      for (const step of steps) {
        const result = await fixture.useCase.execute({
          storeId: 'store-1',
          paymentId: confirmed.id,
          amount: step,
        });
        fees.push(result.refund.feeRefunded);
      }
      return { payment: confirmed, account, fees, repos: fixture.repos };
    }

    it('never returns more fee than the payment charged (100, fee 17, 50 + 50)', async () => {
      const { payment: refunded, account, fees } = await refundInSteps(100, 17, [50, 50]);

      // Antes: 9 + 9 = 18, e 1 centavo ficava preso em pending.
      expect(fees).toEqual([9, 8]);
      expect(refunded.status).toBe(PaymentStatus.REFUNDED);
      expect(account.pending).toBe(0);
    });

    it('closes exactly at the fee when the last refund empties the payment (1000, fee 20, 333 x 3 + 1)', async () => {
      const { fees, account } = await refundInSteps(1_000, 20, [333, 333, 333, 1]);

      expect(fees.reduce((total, fee) => total + fee, 0)).toBe(20);
      expect(account.pending).toBe(0);
      expect(account.available).toBe(0);
    });

    it('takes from pending only what this payment put there (3, fee 1, 1 + 1 + 1)', async () => {
      // Antes: taxa 0 nos tres, deducao 3 sobre um pending de 2, e o terceiro
      // estorno estourava com saldo insuficiente.
      const { fees, account, payment: refunded } = await refundInSteps(3, 1, [1, 1, 1]);

      expect(fees.reduce((total, fee) => total + fee, 0)).toBe(1);
      expect(account.pending).toBe(0);
      expect(refunded.status).toBe(PaymentStatus.REFUNDED);
    });

    it('leaves the release a non-negative fee and the exact pending after partial refunds', async () => {
      const { payment: refunded, account, repos } = await refundInSteps(1_000, 20, [333, 333, 333]);

      const release = new ReleasePaymentUseCase({
        execute: async (work: any) =>
          work({
            ...repos,
            paymentRepository: {
              findByIdForUpdate: vi.fn(async () => refunded),
              update: vi.fn(),
            },
            accountRepository: {
              findByStoreIdAndEnvironmentForUpdate: vi.fn(async () => account),
              update: vi.fn(),
            },
          }),
      });

      await release.execute({ paymentId: refunded.id, systemInitiated: true });

      const released = repos.transactionRepository.save.mock.calls.at(-1)?.[0];
      expect(released.type).toBe(TransactionType.PAYMENT_RELEASED);
      expect(released.amount).toBe(1);
      expect(released.fee).toBeGreaterThanOrEqual(0);
      expect(released.netAmount).toBeLessThanOrEqual(released.amount);
      expect(account.pending).toBe(0);
      expect(account.available).toBe(released.netAmount);
    });

    it('keeps the running fee between zero and the amount still refundable for any split', () => {
      const violations: string[] = [];
      for (let amount = 2; amount <= 60; amount++) {
        for (let fee = 0; fee < amount; fee++) {
          for (let step = 1; step <= amount; step++) {
            let refunded = 0;
            let feeRefunded = 0;
            while (refunded < amount) {
              const refundAmount = Math.min(step, amount - refunded);
              const share = refundFeeShare({
                paymentAmount: amount,
                paymentFee: fee,
                alreadyRefunded: refunded,
                feeAlreadyRefunded: feeRefunded,
                refundAmount,
              });
              refunded += refundAmount;
              feeRefunded += share;
              if (share < 0 || share > refundAmount || fee - feeRefunded < 0) {
                violations.push(`${amount}/${fee}/${step}: share ${share}`);
              } else if (fee - feeRefunded > amount - refunded) {
                violations.push(`${amount}/${fee}/${step}: fee left exceeds amount left`);
              }
            }
            if (feeRefunded !== fee)
              violations.push(`${amount}/${fee}/${step}: total ${feeRefunded}`);
          }
        }
      }
      expect(violations).toEqual([]);
    });
  });
});
