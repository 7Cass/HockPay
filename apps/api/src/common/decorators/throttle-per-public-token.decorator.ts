import {
  applyDecorators,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { Throttle, type ThrottlerOptions } from '@nestjs/throttler';
import {
  THROTTLE_PUBLIC_MUTATION_LIMIT,
  THROTTLE_TTL_MS,
} from '../throttle-config';

/**
 * Conta o rate limit por token publico da URL, e nao por IP.
 *
 * As leituras publicas do checkout (`GET /checkout-sessions/:token` e
 * `GET /payment-links/public/:token`) sao chamadas pelo SSR do Next: para a
 * API, todo comprador chega com o IP do servidor do checkout. Contado por IP,
 * um unico balde de `THROTTLE_LIMIT` por janela era dividido por todas as
 * lojas e compradores, e um pico de checkouts abertos virava 429 para todos.
 *
 * Contado por token, cada checkout tem o proprio balde, com o mesmo limite e a
 * mesma janela do throttler padrao: sobra folga para o SSR, os refreshes e o
 * polling de algumas abas do mesmo comprador (um GET a cada 3-5 s).
 *
 * O limite por IP nao protegia nada aqui: os tokens tem 256 bits, enumerar e
 * inviavel. O que se perde e conter por IP um bot que chuta tokens; cada chute
 * custa um lookup por chave unica que responde 404.
 *
 * A chave no Redis e um hash de rota + tracker (o `generateKey` padrao), entao
 * um token absurdo na URL nao vira uma chave absurda.
 *
 * So vale em rota com `:token` no caminho: o Express nao casa parametro vazio.
 */
export function publicTokenTracker(req: { params?: Record<string, string> }) {
  return `public-token:${req.params?.token}`;
}

export const ThrottlePerPublicToken = () =>
  Throttle({ default: { getTracker: publicTokenTracker } });

/** Nome do throttler que conta as mutacoes publicas por token. */
export const PUBLIC_TOKEN_THROTTLER = 'public-token';

const PUBLIC_MUTATION_PER_TOKEN = 'hockpay:public-mutation-per-token';

/**
 * Segundo throttler do AppModule, ao lado do padrao por IP. O Nest roda todo
 * throttler registrado em toda rota; este so conta onde
 * `@ThrottlePublicMutationPerToken()` marcou, e pula o resto.
 */
export const publicTokenThrottler: ThrottlerOptions = {
  name: PUBLIC_TOKEN_THROTTLER,
  ttl: THROTTLE_TTL_MS,
  limit: THROTTLE_PUBLIC_MUTATION_LIMIT,
  getTracker: publicTokenTracker,
  skipIf: (context: ExecutionContext) =>
    Reflect.getMetadata(PUBLIC_MUTATION_PER_TOKEN, context.getHandler()) !==
    true,
};

/**
 * Teto por token de uma mutacao publica (o `fulfill` do checkout), somado ao
 * teto global por IP, que continua valendo: o comprador chama do navegador,
 * entao o IP e o dele, e trocar de token nao escapa do teto do IP.
 *
 * Cada Recusa grava uma tentativa, e o teto por token contem um retry em laco
 * que inflaria as tentativas da Taxa de Recusa.
 */
export const ThrottlePublicMutationPerToken = () =>
  applyDecorators(
    SetMetadata(PUBLIC_MUTATION_PER_TOKEN, true),
    Throttle({
      [PUBLIC_TOKEN_THROTTLER]: {
        limit: THROTTLE_PUBLIC_MUTATION_LIMIT,
        ttl: THROTTLE_TTL_MS,
        getTracker: publicTokenTracker,
      },
    }),
  );
