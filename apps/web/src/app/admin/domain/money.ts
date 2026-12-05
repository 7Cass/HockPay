/**
 * Dinheiro na mesa: reais digitados por gente, centavos na API.
 *
 * O parser mora em `core/money/reais.ts`, porque o painel do lojista precisa
 * do mesmo, e chega aqui pela costura. É estrito de propósito: `10.50` é
 * recusado em vez de lido como R$ 1.050,00.
 */
import type { WithdrawalPolicy } from './api-contracts';

export { centsToReaisText, parseReaisToCents } from './api-contracts';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Centavos em reais, para frase montada em código — uma mensagem de erro, por
 * exemplo. No template, o `currency` pipe continua sendo o caminho.
 */
export function formatCents(cents: number): string {
  return BRL.format(cents / 100);
}

/**
 * A regra de saque, como a mesa avisa com ela.
 *
 * Os números vêm da API (`GET /operator/stores/:id/withdrawal-policy`), a
 * mesma instância que recusa o saque, com o dia da conta do ambiente na tela.
 * O que mora aqui são as frases e a ordem em que a mesa reclama. Quem decide
 * continua sendo a API, e quando os dois divergirem a tela mostra a mensagem
 * dela.
 *
 * O limite do dia é da conta, não de quem saca: saque do lojista e da mesa
 * gastam o mesmo dia.
 */

/**
 * Por que a mesa não pode sacar nada agora, ou `null` se pode — o que desliga
 * o botão antes de abrir o painel.
 */
export function withdrawalUnavailable(
  available: number,
  environment: string,
  { policy, today }: WithdrawalPolicy,
): string | null {
  if (today.remainingCount === 0) {
    return `A loja já fez os ${policy.dailyCountLimit} saques do dia em ${environment}.`;
  }
  if (today.remainingAmountInCents < policy.minAmountInCents) {
    return `O que ainda cabe hoje em ${environment}, ${formatCents(today.remainingAmountInCents)}, está abaixo do mínimo de saque.`;
  }
  if (available < policy.minAmountInCents) {
    return `O disponível ${environment} está abaixo do mínimo de saque, de ${formatCents(policy.minAmountInCents)}.`;
  }
  return null;
}

/**
 * O que está errado com este valor, em fragmento para a dica do campo, ou `''`.
 */
export function withdrawalAmountProblem(
  amount: number,
  available: number,
  environment: string,
  { policy, today }: WithdrawalPolicy,
): string {
  if (amount < policy.minAmountInCents) return `mínimo de ${formatCents(policy.minAmountInCents)}`;
  if (amount > policy.maxAmountInCents) {
    return `máximo de ${formatCents(policy.maxAmountInCents)} por saque`;
  }
  if (amount > today.remainingAmountInCents) {
    return `hoje ainda cabem ${formatCents(today.remainingAmountInCents)} em ${environment}`;
  }
  if (amount > available) return `maior que o disponível em ${environment}`;
  return '';
}

/**
 * A parte da taxa que um estorno devolve, como o core a calcula
 * (`refundFeeShare`, no `CreateRefundUseCase`).
 *
 * A conta é sobre o acumulado, não sobre o estorno sozinho: a fração da taxa
 * proporcional a tudo o que foi estornado até aqui, menos o que os estornos
 * anteriores já devolveram, presa entre zero e o valor que falta estornar. O
 * estorno que zera o pagamento devolve exatamente o resto da taxa.
 *
 * É cópia, como a política de saque acima. A tela a usa para mostrar na
 * confirmação o que vai ser lançado; quem lança é a API.
 */
export function refundFeeShare(input: {
  paymentAmount: number;
  paymentFee: number;
  alreadyRefunded: number;
  feeAlreadyRefunded: number;
  refundAmount: number;
}): number {
  const refundedAfter = input.alreadyRefunded + input.refundAmount;
  const amountLeftAfter = input.paymentAmount - refundedAfter;
  const feeLeft = Math.max(0, input.paymentFee - input.feeAlreadyRefunded);

  const cumulativeTarget =
    amountLeftAfter === 0
      ? input.paymentFee
      : Math.round((input.paymentFee * refundedAfter) / input.paymentAmount);

  const lower = Math.max(0, feeLeft - amountLeftAfter);
  const upper = Math.min(input.refundAmount, feeLeft);

  return Math.min(upper, Math.max(lower, cumulativeTarget - input.feeAlreadyRefunded));
}
