import { describe, expect, it } from 'vitest';
import * as core from './index';

/**
 * A superficie publica do core: o que apps e infra importam de
 * `@hockpay/core`. Helpers que so existem para os use cases dividirem codigo
 * entre si ficam dentro; exporta-los convida um app a montar a sua propria
 * versao de um caminho que tem de ser um so (a expiracao, o payload de
 * evento, o saneamento do saque).
 */
describe('@hockpay/core public surface', () => {
  it.each([
    'expirePendingPayment',
    'expireIfOverdue',
    'paymentEventPayload',
    'enrichPaymentAttempt',
    'storeWideTally',
    'sanitizeWithdrawal',
  ])('keeps the internal helper %s inside core', (name) => {
    expect(core).not.toHaveProperty(name);
  });

  it('still exports what the apps and infrastructure use from those modules', () => {
    expect(core.ExpirePaymentUseCase).toBeTypeOf('function');
    expect(core.CreateWithdrawalUseCase).toBeTypeOf('function');
    expect(core.ListBankAccountsUseCase).toBeTypeOf('function');
    // O repositorio de Payment Link numera as tentativas por aqui.
    expect(core.enrichPaymentAttempts).toBeTypeOf('function');
  });
});
