import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { JwtOnlyGuard } from '../auth/guards/jwt-only.guard';
import { BankAccountController } from './bank-account.controller';

describe('BankAccountController', () => {
  it('is JWT-only as a whole, listing included', () => {
    // Not public: the global JwtAuthGuard demands the session cookie.
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, BankAccountController)).toBe(
      undefined,
    );
    // And a cookie sent with a `Bearer hk_*` (which CombinedAuthGuard resolves
    // as the API key) is refused on every route, GET included.
    expect(Reflect.getMetadata(GUARDS_METADATA, BankAccountController)).toEqual(
      [CombinedAuthGuard, JwtOnlyGuard],
    );
  });
});
