import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  IListOpenSuspicionsOutput,
  IResolveSuspicionOutput,
  ListOpenSuspicionsUseCase,
  ResolveSuspicionUseCase,
} from '@hockpay/core';
import { getRequestId } from '../../common/request-id';
import {
  CurrentOperator,
  type CurrentOperatorData,
} from './decorators/current-operator.decorator';
import { OperatorRoute } from './decorators/operator-route.decorator';
import { OperatorOffsetPageQueryDto } from './dtos/operator-offset-page-query.dto';
import { ResolveSuspicionDto } from './dtos/operator-suspicion.dto';

/**
 * The Suspicions the risk engine raised (docs/adr/0011).
 *
 * Separate from the LIVE queue: a Suspicion is a different decision. The
 * routes take no `environment`, unlike the rest of the desk (docs/adr/0007):
 * a Suspicion only exists in LIVE, and a parameter that accepts one value
 * would be noise. Reading the list is a pure read and writes nothing on the
 * trail; investigating the store is `GET /operator/stores/:id`. Deciding is
 * not `@Idempotent()`: the verdict is final, so a repeat is a harmless 409.
 */
@Controller('operator/suspicions')
@OperatorRoute()
export class OperatorSuspicionController {
  constructor(
    private readonly listOpenSuspicionsUseCase: ListOpenSuspicionsUseCase,
    private readonly resolveSuspicionUseCase: ResolveSuspicionUseCase,
  ) {}

  /**
   * GET /operator/suspicions
   *
   * Open Suspicions, oldest first, with the total beside the page.
   */
  @Get()
  async listOpen(
    @Query() query: OperatorOffsetPageQueryDto,
  ): Promise<IListOpenSuspicionsOutput> {
    return this.listOpenSuspicionsUseCase.execute({
      limit: query.limit,
      offset: query.offset,
    });
  }

  /**
   * POST /operator/suspicions/:id/decision
   *
   * Confirms or dismisses an open Suspicion, with a reason, and writes
   * `store.suspicion_confirmed` or `store.suspicion_dismissed` on the trail.
   * Only a verdict: the store is not suspended and no money moves.
   */
  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Param('id') id: string,
    @Body() dto: ResolveSuspicionDto,
    @CurrentOperator() operator: CurrentOperatorData,
    @Req() req?: Request,
  ): Promise<IResolveSuspicionOutput> {
    return this.resolveSuspicionUseCase.execute({
      operatorId: operator.operatorId,
      suspicionId: id,
      verdict: dto.verdict,
      reason: dto.reason as string,
      requestId: getRequestId(req),
    });
  }
}
