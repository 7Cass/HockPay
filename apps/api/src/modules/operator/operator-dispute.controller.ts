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
  DecideDisputeUseCase,
  GetDisputeForOperatorUseCase,
  IDecideDisputeOutput,
  IGetDisputeForOperatorOutput,
  IListDisputesForOperatorOutput,
  ListDisputesForOperatorUseCase,
} from '@hockpay/core';
import { getRequestId } from '../../common/request-id';
import {
  CurrentOperator,
  type CurrentOperatorData,
} from './decorators/current-operator.decorator';
import { OperatorRoute } from './decorators/operator-route.decorator';
import {
  DecideDisputeDto,
  ListOperatorDisputesQueryDto,
} from './dtos/operator-dispute.dto';

/**
 * The Disputas of every store, for the desk to decide (docs/adr/0015).
 *
 * The reads are pure: they write nothing on the trail, like the Suspicions;
 * investigating the store is `GET /operator/stores/:id`. The list filters by
 * `environment` without demanding it (docs/adr/0007): a queue of all stores
 * mixes both ledgers, and every item says which is its own. The detail takes
 * none, because the id already names one Disputa.
 *
 * Deciding moves money, so the body confirms the `environment`, as the desk's
 * refund does. It is not `@Idempotent()`: the outcome is final, so a repeat is
 * a harmless 409.
 */
@Controller('operator/disputes')
@OperatorRoute()
export class OperatorDisputeController {
  constructor(
    private readonly listDisputesForOperatorUseCase: ListDisputesForOperatorUseCase,
    private readonly getDisputeForOperatorUseCase: GetDisputeForOperatorUseCase,
    private readonly decideDisputeUseCase: DecideDisputeUseCase,
  ) {}

  /**
   * GET /operator/disputes
   *
   * Newest first, with the total of the filter beside the page.
   */
  @Get()
  async list(
    @Query() query: ListOperatorDisputesQueryDto,
  ): Promise<IListDisputesForOperatorOutput> {
    return this.listDisputesForOperatorUseCase.execute({
      statuses: query.status,
      environment: query.environment,
      storeId: query.storeId,
      limit: query.limit,
      offset: query.offset,
    });
  }

  /**
   * GET /operator/disputes/:id
   *
   * The Disputa with its store, its payment, the raw Motivo, the Prazo de
   * resposta and the Evidencia.
   */
  @Get(':id')
  async get(@Param('id') id: string): Promise<IGetDisputeForOperatorOutput> {
    return this.getDisputeForOperatorUseCase.execute({ disputeId: id });
  }

  /**
   * POST /operator/disputes/:id/decision
   *
   * WON or LOST, with a reason, only from UNDER_REVIEW. The ledger entry, the
   * `dispute.*` event and the `store.dispute_won|lost` trail line share one
   * transaction.
   */
  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Param('id') id: string,
    @Body() dto: DecideDisputeDto,
    @CurrentOperator() operator: CurrentOperatorData,
    @Req() req?: Request,
  ): Promise<IDecideDisputeOutput> {
    return this.decideDisputeUseCase.execute({
      operatorId: operator.operatorId,
      disputeId: id,
      outcome: dto.outcome,
      environment: dto.environment,
      reason: dto.reason,
      requestId: getRequestId(req),
    });
  }
}
