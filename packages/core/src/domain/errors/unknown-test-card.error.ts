import { DomainError } from './domain-error';

/**
 * Numero bem formado que nao esta no catalogo de Cartoes de teste. O Hockpay e
 * simulado em TEST e em LIVE, entao qualquer outro numero e recusado na porta:
 * e a guarda de que nenhum cartao de verdade entra (ADR 0013).
 */
export class UnknownTestCardError extends DomainError {
  constructor() {
    super(
      'Card number is not in the Test Card catalog: use um Cartao de teste. Hockpay is a simulator and only accepts its public Test Cards.',
      'UNKNOWN_TEST_CARD',
    );
  }
}
