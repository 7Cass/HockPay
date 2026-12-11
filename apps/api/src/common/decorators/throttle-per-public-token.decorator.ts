import { Throttle } from '@nestjs/throttler';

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
 *
 * Uma mutacao publica (o `fulfill` do checkout) passa um `limit` menor: o balde
 * continua sendo do token, mas cada Recusa grava uma tentativa, e o teto contem
 * um retry em laco que inflaria as tentativas da Taxa de Recusa.
 */
export function publicTokenTracker(req: { params?: Record<string, string> }) {
  return `public-token:${req.params?.token}`;
}

export const ThrottlePerPublicToken = (options: { limit?: number } = {}) =>
  Throttle({ default: { ...options, getTracker: publicTokenTracker } });
