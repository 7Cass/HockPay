import { AccountObject, NextRelease } from '@hockpay/core';

export class AccountResponseDto {
  account: AccountObject;
  /** A proxima Liberacao, ou nulo sem nada a receber. */
  nextRelease: NextRelease | null;
}
