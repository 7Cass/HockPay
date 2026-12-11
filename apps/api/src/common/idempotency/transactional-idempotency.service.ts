import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Environment, IdempotencyReservationStatus } from '@hockpay/core';
import type {
  CachedIdempotencyResponse,
  ITransactedRepositories,
  IUnitOfWork,
} from '@hockpay/core';
import { IdempotencyCacheService } from '../../infra/services/idempotency-cache.service';
import {
  createIdempotencyFingerprint,
  generateIdempotencyCacheKey,
  IdempotencyFingerprint,
} from './idempotency-fingerprint';

export interface TransactionalIdempotencyInput<
  TResponse,
  TPrecondition = void,
> {
  idempotencyKey: string;
  storeId: string;
  environment: Environment;
  method: string;
  path: string;
  body: unknown;
  /**
   * Fingerprint ja calculado pelo IdempotencyInterceptor sobre o body cru
   * (`getIdempotencyRequestContext(req)?.fingerprint`). Quando vem, vale
   * sobre `body`: o interceptor compara as retentativas com o body cru, entao
   * o registro precisa nascer do mesmo hash.
   */
  fingerprint?: IdempotencyFingerprint;
  responseStatus: number;
  ttlSeconds?: number;
  /**
   * Roda na mesma transacao, antes da reserva. A reserva tem FK para a loja:
   * quem recebe o `storeId` de fora da sessao (a mesa) confere aqui que ela
   * existe, e a recusa sobe sem reservar a chave. O que ela devolve (a loja
   * lida) chega a `operation`, que nao precisa ler de novo.
   */
  precondition?: (repos: ITransactedRepositories) => Promise<TPrecondition>;
  operation: (
    repos: ITransactedRepositories,
    precondition: TPrecondition,
  ) => Promise<TResponse>;
}

export interface TransactionalIdempotencyResult<TResponse> {
  body: TResponse;
  status: number;
  replayed: boolean;
}

@Injectable()
export class TransactionalIdempotencyService {
  constructor(
    @Inject('IUnitOfWork') private readonly unitOfWork: IUnitOfWork,
    private readonly cacheService: IdempotencyCacheService,
  ) {}

  async execute<TResponse extends object, TPrecondition = void>(
    input: TransactionalIdempotencyInput<TResponse, TPrecondition>,
  ): Promise<TransactionalIdempotencyResult<TResponse>> {
    const fingerprint =
      input.fingerprint ??
      createIdempotencyFingerprint({
        method: input.method,
        path: input.path,
        body: input.body,
      });
    let cacheTtlSeconds = input.ttlSeconds;

    const result = await this.unitOfWork.execute(async (repos) => {
      const preconditionResult = (await input.precondition?.(
        repos,
      )) as TPrecondition;

      const reservation = await repos.idempotencyKeyRepository.reserve({
        key: input.idempotencyKey,
        storeId: input.storeId,
        environment: input.environment,
        requestMethod: fingerprint.requestMethod,
        requestPath: fingerprint.requestPath,
        requestHash: fingerprint.requestHash,
        ttlSeconds: input.ttlSeconds,
      });

      if (reservation.status === IdempotencyReservationStatus.CONFLICT) {
        throw new ConflictException({
          error: {
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            message:
              'Idempotency key was already used with a different request',
          },
        });
      }

      if (reservation.status === IdempotencyReservationStatus.IN_PROGRESS) {
        throw new ConflictException({
          error: {
            code: 'IDEMPOTENCY_KEY_IN_PROGRESS',
            message: 'Idempotency key is currently being processed',
          },
        });
      }

      if (reservation.status === IdempotencyReservationStatus.REPLAY) {
        // O replay recacheia so pelo que resta do registro, nao pelo TTL
        // pedido agora.
        cacheTtlSeconds = Math.floor(
          (reservation.key.expiresAt.getTime() - Date.now()) / 1000,
        );
        return {
          body: reservation.key.responseBody as TResponse,
          status: reservation.key.responseStatus!,
          replayed: true,
        };
      }

      const body = await input.operation(repos, preconditionResult);
      const persistedBody = this.toJsonRecord(body);
      await repos.idempotencyKeyRepository.complete(
        reservation.key.id,
        persistedBody,
        input.responseStatus,
      );

      return {
        body,
        status: input.responseStatus,
        replayed: false,
      };
    });

    if (cacheTtlSeconds !== undefined && cacheTtlSeconds <= 0) {
      return result;
    }

    await this.cacheCompletedResponse({
      idempotencyKey: input.idempotencyKey,
      storeId: input.storeId,
      environment: input.environment,
      ttlSeconds: cacheTtlSeconds,
      response: {
        requestMethod: fingerprint.requestMethod,
        requestPath: fingerprint.requestPath,
        requestHash: fingerprint.requestHash,
        responseBody: this.toJsonRecord(result.body),
        responseStatus: result.status,
      },
    });

    return result;
  }

  private async cacheCompletedResponse(input: {
    idempotencyKey: string;
    storeId: string;
    environment: Environment;
    ttlSeconds?: number;
    response: CachedIdempotencyResponse;
  }): Promise<void> {
    try {
      await this.cacheService.set(
        generateIdempotencyCacheKey(
          input.idempotencyKey,
          input.storeId,
          input.environment,
        ),
        input.response,
        input.ttlSeconds,
      );
    } catch {
      // Redis is an optimization only; PostgreSQL remains the source of truth.
    }
  }

  private toJsonRecord(value: object): Record<string, unknown> {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  }
}
