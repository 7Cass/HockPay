import { Module, Global } from '@nestjs/common';
import { IdempotencyInterceptor } from '../../common/interceptors/idempotency.interceptor';
import { TransactionalIdempotencyService } from '../../common/idempotency/transactional-idempotency.service';

/**
 * Idempotency Module
 *
 * Provides idempotency support for the API.
 * This module is global so the @Idempotent() decorator can be used anywhere.
 *
 * `IIdempotencyKeyRepository`, `IUnitOfWork` e o `IdempotencyCacheService`
 * (adapter com conexao Redis propria) vem do InfrastructureModule global —
 * registra-los aqui tambem criaria duas instancias do mesmo token.
 */
@Global()
@Module({
  providers: [IdempotencyInterceptor, TransactionalIdempotencyService],
  exports: [IdempotencyInterceptor, TransactionalIdempotencyService],
})
export class IdempotencyModule {}
