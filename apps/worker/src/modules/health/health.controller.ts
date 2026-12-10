import { Controller, Get } from '@nestjs/common';
import { ReadinessResponse, WorkerHealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: WorkerHealthService) {}

  @Get('live')
  liveness() {
    return { status: 'ok' };
  }

  @Get('ready')
  readiness(): Promise<ReadinessResponse> {
    return this.health.readiness();
  }
}
