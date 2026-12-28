import { Environment } from '@hockpay/core';
import { AccountController } from './account.controller';

describe('AccountController', () => {
  const account = { id: 'acc-1', available: 0, pending: 9881, blocked: 0 };

  it.each([{ at: new Date('2026-12-30T03:00:00.000Z'), amount: 9881 }, null])(
    'answers the next Liberacao beside the account: %j',
    async (nextRelease) => {
      const getAccount = {
        execute: jest.fn().mockResolvedValue({ account, nextRelease }),
      };
      const controller = new AccountController(getAccount as never);

      await expect(
        controller.getMyAccount('store-1', Environment.LIVE),
      ).resolves.toEqual({ account, nextRelease });
      expect(getAccount.execute).toHaveBeenCalledWith({
        storeId: 'store-1',
        environment: Environment.LIVE,
      });
    },
  );
});
