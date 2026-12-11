import { describe, expect, it } from 'vitest';
import { Account } from './account.entity';
import { InvalidBalanceError } from '../errors/invalid-balance.error';
import { DomainError } from '../errors/domain-error';
import { Environment } from '../value-objects/environment.vo';

describe('Account', () => {
  it('throws InvalidBalanceError when deducting more than available', () => {
    const account = Account.create({ storeId: 'store-1', environment: Environment.TEST });
    account.addToPending(1000);
    account.releaseFromPending(1000);

    expect(() => account.deductFromAvailable(1001)).toThrow(InvalidBalanceError);
    try {
      account.deductFromAvailable(1001);
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as InvalidBalanceError).code).toBe('INVALID_BALANCE');
    }
  });

  it('throws InvalidBalanceError for a negative amount', () => {
    const account = Account.create({ storeId: 'store-1', environment: Environment.TEST });
    expect(() => account.addToPending(-1)).toThrow(InvalidBalanceError);
  });

  it('a Disputa pode deixar o disponivel negativo, mas o pendente e o bloqueado nao', () => {
    const account = Account.create({ storeId: 'store-1', environment: Environment.TEST });
    account.addToPending(9835);

    account.holdForDispute(10000);
    account.chargeFee(1500);

    expect(account.available).toBe(-11500);
    expect(account.blocked).toBe(10000);
    expect(account.pending).toBe(9835);
    expect(() => account.deductFromBlocked(10001)).toThrow(InvalidBalanceError);
    expect(() => account.deductFromPending(9836)).toThrow(InvalidBalanceError);
    // O que sai do disponivel por pedido da loja continua exigindo saldo.
    expect(() => account.block(1)).toThrow(InvalidBalanceError);
    expect(() => account.withdraw(1)).toThrow(InvalidBalanceError);
  });
});
