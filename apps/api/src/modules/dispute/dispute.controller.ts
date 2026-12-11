import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  Environment,
  GetDisputeUseCase,
  InvalidSimulationActionError,
  ListDisputesUseCase,
  SimulateDisputeOutcomeUseCase,
  SubmitDisputeEvidenceUseCase,
} from '@hockpay/core';
import type {
  DisputeOutcome,
  ISubmitDisputeEvidenceInput,
  IUnitOfWork,
} from '@hockpay/core';
import { Public } from '../auth/decorators/public.decorator';
import { CurrentStore } from '../auth/decorators/current-store.decorator';
import { CurrentEnvironment } from '../auth/decorators/current-environment.decorator';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { TransactionalIdempotencyService } from '../../common/idempotency/transactional-idempotency.service';
import {
  getIdempotencyRequestContext,
  readIdempotencyKeyHeader,
} from '../../common/idempotency/idempotency-request-context';
import { getRequestId } from '../../common/request-id';
import {
  DisputeResponseDto,
  DisputeWithPaymentResponseDto,
  ListDisputesQueryDto,
  ListDisputesResponseDto,
  SubmitDisputeEvidenceDto,
} from './dtos/dispute.dto';

/** The route says `win` and `lose`; the Disputa says WON and LOST. */
const SIMULATED_OUTCOMES: Readonly<Record<string, DisputeOutcome>> = {
  win: 'WON',
  lose: 'LOST',
};

/**
 * Disputas de cartao (docs/adr/0015), for the integrator and the dashboard.
 *
 * API key or session (CombinedAuthGuard). Every route reads and acts only on
 * the Disputas of the caller's store and environment: anything else is 404
 * `DISPUTE_NOT_FOUND`. Opening is `POST /payments/:id/simulate/dispute`, next
 * to the other payment simulations.
 */
@Controller('disputes')
@Public()
@UseGuards(CombinedAuthGuard)
export class DisputeController {
  constructor(
    private readonly listDisputesUseCase: ListDisputesUseCase,
    private readonly getDisputeUseCase: GetDisputeUseCase,
    private readonly submitEvidenceUseCase: SubmitDisputeEvidenceUseCase,
    private readonly simulateOutcomeUseCase: SimulateDisputeOutcomeUseCase,
    private readonly idempotencyService: TransactionalIdempotencyService,
    @Inject('IUnitOfWork') private readonly unitOfWork: IUnitOfWork,
  ) {}

  /** GET /api/v1/disputes?status=&page=&limit= */
  @Get()
  @HttpCode(HttpStatus.OK)
  async listDisputes(
    @Query() query: ListDisputesQueryDto,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<ListDisputesResponseDto> {
    return this.listDisputesUseCase.execute({
      storeId,
      environment,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
  }

  /** GET /api/v1/disputes/:id */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async getDispute(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<DisputeResponseDto> {
    return this.getDisputeUseCase.execute({
      storeId,
      environment,
      disputeId: id,
    });
  }

  /**
   * POST /api/v1/disputes/:id/evidence
   *
   * The merchant's one answer. Accepts `Idempotency-Key`: a replay with the
   * same key returns the stored answer (and `x-idempotency-replayed: true`)
   * instead of the 409 `DISPUTE_NOT_OPEN` a second answer gets.
   */
  @Post(':id/evidence')
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  async submitEvidence(
    @Param('id') id: string,
    @Body() dto: SubmitDisputeEvidenceDto,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
    @Req() req: Request,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<DisputeResponseDto> {
    const input: ISubmitDisputeEvidenceInput = {
      storeId,
      environment,
      disputeId: id,
      requestId: getRequestId(req),
      evidence: {
        text: dto.text,
        trackingCode: dto.trackingCode,
        deliveredAt: dto.deliveredAt ? new Date(dto.deliveredAt) : undefined,
        orderUrl: dto.orderUrl,
      },
    };
    const idempotencyKey =
      getIdempotencyRequestContext(req)?.key ?? readIdempotencyKeyHeader(req);

    if (!idempotencyKey) {
      return this.unitOfWork.execute((repos) =>
        this.submitEvidenceUseCase.executeInTransaction(input, repos),
      );
    }

    res?.setHeader('x-idempotency-key', idempotencyKey);
    const result = await this.idempotencyService.execute<DisputeResponseDto>({
      idempotencyKey,
      storeId,
      environment,
      method: req.method,
      path: req.path,
      body: dto,
      fingerprint: getIdempotencyRequestContext(req)?.fingerprint,
      responseStatus: HttpStatus.OK,
      ttlSeconds: getIdempotencyRequestContext(req)?.ttlSeconds,
      operation: (repos) =>
        this.submitEvidenceUseCase.executeInTransaction(input, repos),
    });

    res?.status(result.status);
    res?.setHeader('x-idempotency-replayed', String(result.replayed));
    return result.body;
  }

  /**
   * POST /api/v1/disputes/:id/simulate/win | /simulate/lose
   *
   * TEST only. Decides an OPEN or UNDER_REVIEW Disputa; a closed one is 409.
   */
  @Post(':id/simulate/:outcome')
  @HttpCode(HttpStatus.OK)
  async simulateOutcome(
    @Param('id') id: string,
    @Param('outcome') outcome: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
    @Req() req?: Request,
  ): Promise<DisputeWithPaymentResponseDto> {
    if (!Object.hasOwn(SIMULATED_OUTCOMES, outcome)) {
      throw new InvalidSimulationActionError(outcome);
    }
    return this.simulateOutcomeUseCase.execute({
      storeId,
      environment,
      disputeId: id,
      outcome: SIMULATED_OUTCOMES[outcome],
      requestId: getRequestId(req),
    });
  }
}
