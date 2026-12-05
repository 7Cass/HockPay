/**
 * A frase do envelope de erro da API (`{ error: { code, message, ... } }`),
 * lida de um erro qualquer.
 *
 * `HttpErrorResponse.error` é `any` na tipagem do Angular, e cada tela lia
 * `err.error?.error?.message` na unha. Aqui a leitura é a mesma, só que
 * tipada: devolve a frase quando ela é texto e `undefined` em qualquer outro
 * caso, para quem chama seguir com o `||` do fallback como antes.
 *
 * A API sempre manda `message` como texto (o `HttpExceptionFilter` junta o
 * array da validação com vírgula). O console do lojista tem a versão completa
 * em `merchant/domain/api-error.ts` (`toApiFailure`, com `code` e `status`);
 * esta é a mínima, para quem só mostra a frase.
 */
export function apiErrorMessage(err: unknown): string | undefined {
  const envelope = at(at(err, 'error'), 'error');
  const text = at(envelope, 'message');
  return typeof text === 'string' ? text : undefined;
}

function at(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
