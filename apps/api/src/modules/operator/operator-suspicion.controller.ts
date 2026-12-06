import { Controller, Get, Query } from '@nestjs/common';
import {
  IListOpenSuspicionsOutput,
  ListOpenSuspicionsUseCase,
} from '@hockpay/core';
import { OperatorRoute } from './decorators/operator-route.decorator';
import { OperatorOffsetPageQueryDto } from './dtos/operator-offset-page-query.dto';

/**
 * The Suspicions the risk engine raised (docs/adr/0011).
 *
 * Separate from the LIVE queue: a Suspicion is a different decision. The
 * routes take no `environment`, unlike the rest of the desk (docs/adr/0007):
 * a Suspicion only exists in LIVE, and a parameter that accepts one value
 * would be noise. Reading the list is a pure read and writes nothing on the
 * trail; investigating the store is `GET /operator/stores/:id`.
 */
@Controller('operator/suspicions')
@OperatorRoute()
export class OperatorSuspicionController {
  constructor(
    private readonly listOpenSuspicionsUseCase: ListOpenSuspicionsUseCase,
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
}
