import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { JwtOnlyGuard } from '../auth/guards/jwt-only.guard';
import { DashboardController } from './dashboard.controller';

describe('DashboardController', () => {
  it('is JWT-only, even with a session cookie sent alongside an API key', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, DashboardController)).toBe(
      undefined,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, DashboardController)).toEqual([
      CombinedAuthGuard,
      JwtOnlyGuard,
    ]);
  });
});
