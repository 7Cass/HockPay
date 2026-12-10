import { DomainError } from './domain-error';

/**
 * O cartao veio mal formado: campo faltando, numero que falha no Luhn, mes
 * fora de 1-12, ano ou CVV com tamanho errado. E erro de quem integra, nao
 * Recusa. A mensagem nomeia o campo e nunca repete o valor recebido.
 */
export class InvalidCardError extends DomainError {
  constructor(
    public readonly field: string,
    problem: string,
  ) {
    super(`Invalid card: ${field} ${problem}.`, 'INVALID_CARD');
  }
}
