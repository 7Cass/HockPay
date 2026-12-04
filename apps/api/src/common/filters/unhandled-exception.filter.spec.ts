import { ArgumentsHost } from '@nestjs/common';
import { UnhandledExceptionFilter } from './unhandled-exception.filter';

describe('UnhandledExceptionFilter', () => {
  it('answers an unknown error in the API error envelope with requestId', () => {
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({
          id: 'req-1',
          url: '/api/v1/payment-links/public/x/pay',
        }),
      }),
    } as unknown as ArgumentsHost;

    new UnhandledExceptionFilter().catch(
      new TypeError('document.replace is not a function'),
      host,
    );

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: expect.objectContaining({
        code: 'INTERNAL_ERROR',
        statusCode: 500,
        requestId: 'req-1',
        path: '/api/v1/payment-links/public/x/pay',
        message: 'An unexpected error occurred',
      }),
    });
  });
});
