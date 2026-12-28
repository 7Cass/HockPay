import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { Environment, GetAccountUseCase } from '@hockpay/core';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { AccountResponseDto } from './dtos/account-response.dto';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentStore } from '../auth/decorators/current-store.decorator';
import { CurrentEnvironment } from '../auth/decorators/current-environment.decorator';

@Controller('accounts')
@Public()
@UseGuards(CombinedAuthGuard)
export class AccountController {
  constructor(private readonly getAccountUseCase: GetAccountUseCase) {}

  /**
   * GET /api/v1/accounts/me
   *
   * Gets the account balance for the currently authenticated store.
   * Returns balances in raw cents, and the next Liberacao beside them.
   */
  @Get('me')
  @HttpCode(HttpStatus.OK)
  async getMyAccount(
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<AccountResponseDto> {
    const result = await this.getAccountUseCase.execute({
      storeId,
      environment,
    });

    return {
      account: result.account,
      nextRelease: result.nextRelease,
    };
  }
}
