import { Module } from '@nestjs/common';
import {
  GetDisputeUseCase,
  ListDisputesUseCase,
  OpenDisputeUseCase,
  SimulateDisputeOutcomeUseCase,
  SubmitDisputeEvidenceUseCase,
} from '@hockpay/core';
import { provideUseCase } from 'src/common/provide-use-case';
import { ApiKeyModule } from '../api-key/api-key.module';
import { AuthModule } from '../auth/auth.module';
import { CombinedAuthGuard } from '../auth/guards/combined-auth.guard';
import { DisputeController } from './dispute.controller';

/**
 * Dispute Module (docs/adr/0015).
 *
 * `OpenDisputeUseCase` is exported for the payment simulation route
 * (`POST /payments/:id/simulate/dispute`). UnitOfWork comes from the global
 * InfrastructureModule.
 */
@Module({
  imports: [AuthModule, ApiKeyModule],
  controllers: [DisputeController],
  providers: [
    CombinedAuthGuard,
    provideUseCase(OpenDisputeUseCase, ['IUnitOfWork']),
    provideUseCase(SubmitDisputeEvidenceUseCase, ['IUnitOfWork']),
    provideUseCase(SimulateDisputeOutcomeUseCase, ['IUnitOfWork']),
    provideUseCase(GetDisputeUseCase, ['IUnitOfWork']),
    provideUseCase(ListDisputesUseCase, ['IUnitOfWork']),
  ],
  exports: [OpenDisputeUseCase],
})
export class DisputeModule {}
