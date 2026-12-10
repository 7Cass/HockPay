import { PaymentExpiredError, UnknownTestCardError } from '@hockpay/core';
import { DomainExceptionFilter } from './domain-exception.filter';

describe('DomainExceptionFilter', () => {
  it('maps public simulate PaymentExpiredError to 422 with the domain code', () => {
    const filter = new DomainExceptionFilter();
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({
          url: '/api/v1/payments/pay-1/simulate/confirm',
          method: 'POST',
          headers: {},
          id: 'req-1',
        }),
      }),
    };

    filter.catch(new PaymentExpiredError('pay-1'), host as never);

    expect(status).toHaveBeenCalledWith(422);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'PAYMENT_EXPIRED',
          statusCode: 422,
          requestId: 'req-1',
        }),
      }),
    );
  });

  it('tells the integrator to use a Test Card when the number is not in the catalog', () => {
    const filter = new DomainExceptionFilter();
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({
          url: '/api/v1/payments',
          method: 'POST',
          headers: {},
        }),
      }),
    };

    filter.catch(new UnknownTestCardError(), host as never);

    expect(status).toHaveBeenCalledWith(422);
    const body = json.mock.calls[0][0];
    expect(body.error.code).toBe('UNKNOWN_TEST_CARD');
    expect(body.error.message).toContain('use um Cartao de teste');
  });
});
