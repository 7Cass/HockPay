import { BadRequestException } from '@nestjs/common';
import type { Request } from 'express';
import type { IdempotencyFingerprint } from './idempotency-fingerprint';

export interface IdempotencyRequestContext {
  key: string;
  ttlSeconds?: number;
  /**
   * Fingerprint do body cru, calculado pelo interceptor antes do
   * ValidationPipe. O servico transacional grava este, e nao o do DTO
   * transformado: os dois divergem quando o DTO converte tipo (quantity
   * '2' -> 2) e a retentativa identica levava 409.
   */
  fingerprint?: IdempotencyFingerprint;
}

/**
 * A chave entra no indice unico (key, store_id, environment). Uma chave de
 * alguns KB passa do limite de linha do btree e a reserva estourava como 500.
 */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

const IDEMPOTENCY_REQUEST_CONTEXT = Symbol('IDEMPOTENCY_REQUEST_CONTEXT');

export function readIdempotencyKeyHeader(
  request?: Request,
): string | undefined {
  const value = request?.headers['idempotency-key'];
  const key = Array.isArray(value) ? value[0] : value;
  const normalized = key?.trim();

  return normalized || undefined;
}

export function assertValidIdempotencyKey(key: string): void {
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BadRequestException({
      error: {
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: `The Idempotency-Key header must have at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      },
    });
  }
}

export function setIdempotencyRequestContext(
  request: Request,
  context: IdempotencyRequestContext,
): void {
  (request as any)[IDEMPOTENCY_REQUEST_CONTEXT] = context;
}

export function getIdempotencyRequestContext(
  request?: Request,
): IdempotencyRequestContext | undefined {
  return request
    ? ((request as any)[IDEMPOTENCY_REQUEST_CONTEXT] as
        | IdempotencyRequestContext
        | undefined)
    : undefined;
}
