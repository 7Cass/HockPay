import { DomainError } from './domain-error';

/**
 * Confirmar, falhar ou expirar um pagamento de cartao pela simulacao. O
 * resultado do cartao foi decidido na autorizacao, quando o pagamento nasceu.
 */
export class CardPaymentAlreadyDecidedError extends DomainError {
  constructor(paymentId: string, action: 'confirm' | 'fail' | 'expire') {
    super(
      `Payment ${paymentId} is a card payment, decided at authorization: it cannot be simulated with ${action}.`,
      'CARD_PAYMENT_ALREADY_DECIDED',
    );
  }
}
