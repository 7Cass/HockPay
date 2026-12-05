import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AlertDeliveryStatus,
  CreateAlertConfigUseCase,
  Environment,
  DeleteAlertConfigUseCase,
  GetAlertConfigUseCase,
  ListAlertConfigsUseCase,
  ListAlertDeliveryLogsUseCase,
  RetryAlertDeliveryLogUseCase,
  TestAlertConfigUseCase,
  UpdateAlertConfigUseCase,
} from '@hockpay/core';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { JwtOnlyGuard } from '../auth/guards/jwt-only.guard';
import { RequireStoreGuard } from '../auth/guards/require-store.guard';
import { CurrentStore } from '../auth/decorators/current-store.decorator';
import { CurrentEnvironment } from '../auth/decorators/current-environment.decorator';
import { CreateAlertDto } from './dtos/create-alert.dto';
import { UpdateAlertDto } from './dtos/update-alert.dto';
import { ListAlertLogsQueryDto } from './dtos/list-alert-logs.dto';
import {
  GetAlertResponseDto,
  ListAlertLogsResponseDto,
  ListAlertsResponseDto,
  RetryAlertLogResponseDto,
  TestAlertResponseDto,
  mapAlertConfigToDto,
  mapAlertDeliveryLogToDto,
} from './dtos/alert-response.dto';

/**
 * Alertas operacionais (Discord) da loja: so sessao do dashboard.
 *
 * Ambiente: toda rota fala no ambiente da sessao. Alerta de outro ambiente
 * responde o mesmo 404 de alerta inexistente, e os logs de entrega herdam o
 * ambiente do alerta -- a mesma regra das rotas de /webhooks.
 *
 * Sem `@Public()` o JwtAuthGuard global ja exige o cookie de sessao, mas ele
 * so preenche `request.user`; o ambiente que `@CurrentEnvironment()` le vem do
 * CombinedAuthGuard. Sem ele toda sessao cairia no default TEST, e uma sessao
 * LIVE criaria e leria alertas TEST. O JwtOnlyGuard recusa o caso de cookie
 * com `Bearer hk_*`, que o CombinedAuthGuard resolveria como chave de API --
 * o mesmo arranjo do DashboardController.
 */
@Controller('alerts')
@UseGuards(CombinedAuthGuard, JwtOnlyGuard, RequireStoreGuard)
export class AlertController {
  constructor(
    private readonly createAlertConfigUseCase: CreateAlertConfigUseCase,
    private readonly listAlertConfigsUseCase: ListAlertConfigsUseCase,
    private readonly getAlertConfigUseCase: GetAlertConfigUseCase,
    private readonly updateAlertConfigUseCase: UpdateAlertConfigUseCase,
    private readonly deleteAlertConfigUseCase: DeleteAlertConfigUseCase,
    private readonly testAlertConfigUseCase: TestAlertConfigUseCase,
    private readonly listAlertDeliveryLogsUseCase: ListAlertDeliveryLogsUseCase,
    private readonly retryAlertDeliveryLogUseCase: RetryAlertDeliveryLogUseCase,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() dto: CreateAlertDto,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<GetAlertResponseDto> {
    const result = await this.createAlertConfigUseCase.execute({
      storeId,
      environment,
      name: dto.name,
      channel: dto.channel,
      discord: dto.discord,
      events: dto.events,
      isActive: dto.isActive,
    });

    return {
      alert: mapAlertConfigToDto(result.alertConfig),
    };
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  async list(
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<ListAlertsResponseDto> {
    const result = await this.listAlertConfigsUseCase.execute({
      storeId,
      environment,
    });

    return {
      alerts: result.alertConfigs.map((alert) =>
        mapAlertConfigToDto(alert.toPublicObject()),
      ),
    };
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async get(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<GetAlertResponseDto> {
    const result = await this.getAlertConfigUseCase.execute({
      storeId,
      environment,
      configId: id,
    });

    return {
      alert: mapAlertConfigToDto(result.alertConfig.toPublicObject()),
    };
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateAlertDto,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<GetAlertResponseDto> {
    const result = await this.updateAlertConfigUseCase.execute({
      storeId,
      environment,
      configId: id,
      name: dto.name,
      discord: dto.discord,
      events: dto.events,
      isActive: dto.isActive,
    });

    return {
      alert: mapAlertConfigToDto(result.alertConfig.toPublicObject()),
    };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<void> {
    await this.deleteAlertConfigUseCase.execute({
      storeId,
      environment,
      configId: id,
    });
  }

  @Post(':id/test')
  @HttpCode(HttpStatus.OK)
  async test(
    @Param('id') id: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<TestAlertResponseDto> {
    const result = await this.testAlertConfigUseCase.execute({
      storeId,
      environment,
      configId: id,
    });

    return {
      success: result.success,
      statusCode: result.statusCode,
      responseBody: result.responseBody,
      error: result.error,
      alert: mapAlertConfigToDto(result.alertConfig.toPublicObject()),
      log: mapAlertDeliveryLogToDto(result.log.toObject()),
    };
  }

  @Get(':id/logs')
  @HttpCode(HttpStatus.OK)
  async listLogs(
    @Param('id') id: string,
    @Query() query: ListAlertLogsQueryDto,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<ListAlertLogsResponseDto> {
    const result = await this.listAlertDeliveryLogsUseCase.execute({
      storeId,
      environment,
      configId: id,
      page: query.page,
      limit: query.limit,
      status: query.status ? AlertDeliveryStatus[query.status] : undefined,
    });

    return {
      logs: result.logs.map((log) => mapAlertDeliveryLogToDto(log.toObject())),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  @Post(':id/logs/:logId/retry')
  @HttpCode(HttpStatus.OK)
  async retryLog(
    @Param('id') id: string,
    @Param('logId') logId: string,
    @CurrentStore() storeId: string,
    @CurrentEnvironment() environment: Environment,
  ): Promise<RetryAlertLogResponseDto> {
    const result = await this.retryAlertDeliveryLogUseCase.execute({
      storeId,
      environment,
      configId: id,
      logId,
    });

    return {
      success: result.success,
      statusCode: result.statusCode,
      responseBody: result.responseBody,
      error: result.error,
      log: mapAlertDeliveryLogToDto(result.log.toObject()),
    };
  }
}
