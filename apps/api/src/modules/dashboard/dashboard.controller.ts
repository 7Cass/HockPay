import {
  Controller,
  Get,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import {
  DashboardOverviewDto,
  Environment,
  GetDashboardOverviewUseCase,
} from '@hockpay/core';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { JwtOnlyGuard } from '../auth/guards/jwt-only.guard';
import { CurrentStore } from '../auth/decorators/current-store.decorator';
import { CurrentEnvironment } from '../auth/decorators/current-environment.decorator';

import { IsOptional, IsString } from 'class-validator';

class DashboardRangeQueryDto {
  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;
}

/**
 * Dashboard screens: JWT only.
 *
 * Without `@Public()` the global JwtAuthGuard already demands the session
 * cookie, so an API key alone never gets here. CombinedAuthGuard stays only to
 * resolve the session context (store, environment) for the decorators, and
 * JwtOnlyGuard refuses the remaining case -- a session cookie sent together
 * with a `Bearer hk_*`, which CombinedAuthGuard would otherwise resolve as the
 * API key.
 */
@Controller({
  path: 'dashboard',
  version: '1',
})
@UseGuards(CombinedAuthGuard, JwtOnlyGuard)
export class DashboardController {
  constructor(
    private readonly getDashboardOverviewUseCase: GetDashboardOverviewUseCase,
  ) {}

  @Get('overview')
  @HttpCode(HttpStatus.OK)
  async getOverview(
    @CurrentStore() storeId: string,
    @Query() query: DashboardRangeQueryDto,
    @CurrentEnvironment() environment: Environment,
  ): Promise<DashboardOverviewDto> {
    const { startDate, endDate } = this.parseDateRange(query);

    return this.getDashboardOverviewUseCase.execute({
      storeId,
      startDate,
      endDate,
      environment,
    });
  }

  private parseDateRange(query: DashboardRangeQueryDto): {
    startDate: Date;
    endDate: Date;
  } {
    const endDate = query.endDate ? new Date(query.endDate) : new Date();

    // Default to 30 days ago if no start date provided
    const defaultStartDate = new Date();
    defaultStartDate.setDate(defaultStartDate.getDate() - 30);
    const startDate = query.startDate
      ? new Date(query.startDate)
      : defaultStartDate;

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw new BadRequestException(
        'Invalid date format provided for metrics filter. Use strict ISO or valid string dates.',
      );
    }

    return { startDate, endDate };
  }
}
