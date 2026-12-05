import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Patch,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  CreateBankAccountUseCase,
  ListBankAccountsUseCase,
  DeleteBankAccountUseCase,
  SetDefaultBankAccountUseCase,
  Environment,
} from '@hockpay/core';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { JwtOnlyGuard } from '../auth/guards/jwt-only.guard';
import { CurrentStore } from '../auth/decorators/current-store.decorator';
import { CurrentEnvironment } from '../auth/decorators/current-environment.decorator';
import { CreateBankAccountDto } from './dtos/create-bank-account.dto';
import { BankAccountResponseDto } from './dtos/bank-account-response.dto';

/**
 * Pix payout destinations: dashboard (JWT) only, listing included.
 *
 * Without `@Public()` the global JwtAuthGuard already demands the session
 * cookie, so an API key alone never gets here. CombinedAuthGuard stays only to
 * resolve the session context (store, environment) for the decorators, and
 * JwtOnlyGuard on the whole class refuses the remaining case -- a session
 * cookie sent together with a `Bearer hk_*`, which CombinedAuthGuard would
 * otherwise resolve as the API key.
 */
@Controller({
  path: 'bank-accounts',
  version: '1',
})
@UseGuards(CombinedAuthGuard, JwtOnlyGuard)
export class BankAccountController {
  constructor(
    private readonly createBankAccountUseCase: CreateBankAccountUseCase,
    private readonly listBankAccountsUseCase: ListBankAccountsUseCase,
    private readonly deleteBankAccountUseCase: DeleteBankAccountUseCase,
    private readonly setDefaultBankAccountUseCase: SetDefaultBankAccountUseCase,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentStore() storeId: string,
    @Body() createDto: CreateBankAccountDto,
  ): Promise<BankAccountResponseDto> {
    const bankAccount = await this.createBankAccountUseCase.execute({
      ...createDto,
      storeId,
    });

    return BankAccountResponseDto.fromDomain(bankAccount);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  async list(
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<BankAccountResponseDto[]> {
    // As contagens seguem a sessao; `hasWithdrawals`, que trava a exclusao, e da loja.
    const bankAccounts = await this.listBankAccountsUseCase.execute(
      storeId,
      environment,
    );
    return BankAccountResponseDto.fromUsageList(bankAccounts);
  }

  @Patch(':id/default')
  @HttpCode(HttpStatus.OK)
  async setDefault(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
  ): Promise<void> {
    await this.setDefaultBankAccountUseCase.execute(id, storeId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
  ): Promise<void> {
    await this.deleteBankAccountUseCase.execute(id, storeId);
  }
}
