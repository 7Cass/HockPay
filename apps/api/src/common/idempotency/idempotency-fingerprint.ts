import { createHash } from 'crypto';

export interface IdempotencyFingerprint {
  requestMethod: string;
  requestPath: string;
  requestHash: string;
}

export function createIdempotencyFingerprint(input: {
  method: string;
  path: string;
  body: unknown;
}): IdempotencyFingerprint {
  return {
    requestMethod: input.method.toUpperCase(),
    requestPath: input.path,
    requestHash: sha256(stableStringify(withRedactedCard(input.body ?? ''))),
  };
}

/**
 * O numero inteiro e o CVV nunca sao gravados, nem como hash: um hash de 16
 * digitos se reverte por forca bruta. O cartao entra no fingerprint reduzido
 * ao que se pode mostrar (6 primeiros e 4 ultimos digitos), a validade e o
 * titular, o bastante para distinguir um Cartao de teste de outro.
 */
function withRedactedCard(body: unknown): unknown {
  if (!isRecord(body) || !isRecord(body.card)) {
    return body;
  }

  const { number, ...rest } = body.card;
  delete rest.cvc;
  return { ...body, card: { ...rest, number: redactCardNumber(number) } };
}

function redactCardNumber(number: unknown): unknown {
  if (number === undefined) {
    return undefined;
  }
  if (typeof number !== 'string' && typeof number !== 'number') {
    // Nao e um numero de cartao, mas pode carregar um: nada dele entra.
    return '[redacted]';
  }

  const digits = String(number).replace(/\D/g, '');
  return {
    first6: digits.slice(0, 6),
    last4: digits.slice(-4),
    length: digits.length,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function generateIdempotencyCacheKey(
  idempotencyKey: string,
  storeId: string,
  environment: string,
): string {
  return sha256(`${idempotencyKey}:${storeId}:${environment}`);
}

export function matchesIdempotencyFingerprint(
  cached: IdempotencyFingerprint,
  request: IdempotencyFingerprint,
): boolean {
  return (
    cached.requestMethod.toUpperCase() ===
      request.requestMethod.toUpperCase() &&
    cached.requestPath === request.requestPath &&
    cached.requestHash === request.requestHash
  );
}

function sha256(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortObjectKeys(value));
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        const nestedValue = (value as Record<string, unknown>)[key];
        if (nestedValue !== undefined) {
          result[key] = sortObjectKeys(nestedValue);
        }
        return result;
      }, {});
  }

  return value;
}
