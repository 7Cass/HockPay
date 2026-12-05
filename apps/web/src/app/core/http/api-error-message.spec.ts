import { HttpErrorResponse } from '@angular/common/http';

import { apiErrorMessage } from './api-error-message';

describe('apiErrorMessage', () => {
  it('lê a frase do envelope da API', () => {
    const err = new HttpErrorResponse({
      status: 409,
      error: { error: { code: 'STORE_LIVE_NOT_ENABLED', message: 'Loja sem LIVE' } },
    });

    expect(apiErrorMessage(err)).toBe('Loja sem LIVE');
  });

  it('devolve undefined sem envelope, para quem chama cair no fallback', () => {
    expect(apiErrorMessage(new HttpErrorResponse({ status: 0 }))).toBeUndefined();
    expect(
      apiErrorMessage(new HttpErrorResponse({ status: 502, error: '<html>' })),
    ).toBeUndefined();
    expect(apiErrorMessage(new Error('boom'))).toBeUndefined();
    expect(apiErrorMessage(null)).toBeUndefined();
  });

  it('ignora `message` que não é texto', () => {
    expect(apiErrorMessage({ error: { error: { message: 42 } } })).toBeUndefined();
  });
});
