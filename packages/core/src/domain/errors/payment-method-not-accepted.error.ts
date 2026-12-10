import { DomainError } from './domain-error';

/** O comprador escolheu um metodo que a checkout session nao aceita. */
export class PaymentMethodNotAcceptedError extends DomainError {
  constructor(method: string, accepted: readonly string[]) {
    super(
      `This checkout session does not accept ${method}. Accepted: ${accepted.join(', ')}.`,
      'PAYMENT_METHOD_NOT_ACCEPTED',
    );
  }
}
