import type { WithdrawalPolicy } from './api-contracts';

/**
 * A política de saque, como a tela precisa dela.
 *
 * **Os números vêm da API; as frases moram aqui.** A regra — taxa, faixa por
 * saque e limite do dia — chega de `GET /withdrawals/policy`, a mesma instância
 * que o backend usa para recusar, e nenhuma constante daqui a repete. O que
 * este arquivo decide é só a ordem em que a tela reclama e com que palavras.
 *
 * **A tela avisa; quem decide é a API.** Quando os dois divergirem — a conta
 * mudou entre a leitura e o clique, por exemplo —, a mensagem que vale é a do
 * `POST /withdrawals`, e a tela mostra a dela.
 */

export interface WithdrawalIntent {
  /** Em centavos, já lido pelo parser estrito de reais. */
  readonly amount: number;
  /** Saldo disponível do ambiente da sessão, em centavos. */
  readonly available: number;
  readonly hasVerifiedAccount: boolean;
}

/**
 * Por que este saque não pode seguir, ou `null` se pode.
 *
 * A ordem é a de quem preenche: primeiro o destino, depois se ainda cabe saque
 * hoje, depois o valor contra a faixa, o dia e o saldo. Reclamar do valor antes
 * do destino mandaria o lojista corrigir o campo errado.
 */
export function withdrawalBlocker(
  intent: WithdrawalIntent,
  { policy, today }: WithdrawalPolicy,
): string | null {
  if (!intent.hasVerifiedAccount) {
    return 'Selecione uma conta Pix verificada para receber o saque.';
  }
  if (today.remainingCount === 0) {
    return `O limite de ${policy.dailyCountLimit} saques por dia já foi atingido. Tente amanhã.`;
  }
  if (intent.amount < policy.minAmountInCents) {
    return `O valor mínimo para saque é ${money(policy.minAmountInCents)}.`;
  }
  if (intent.amount > policy.maxAmountInCents) {
    return `O valor máximo para saque é ${money(policy.maxAmountInCents)}.`;
  }
  if (intent.amount > today.remainingAmountInCents) {
    return `Hoje ainda cabem ${money(today.remainingAmountInCents)} em saques, de ${money(policy.dailyAmountLimitInCents)} por dia.`;
  }
  if (intent.amount > intent.available) {
    return 'Saldo disponível insuficiente para esse saque.';
  }
  if (intent.amount <= policy.feeInCents) {
    return 'O valor líquido precisa ser maior que zero.';
  }

  return null;
}

export function withdrawalNet(amount: number, { policy }: WithdrawalPolicy): number {
  return Math.max(amount - policy.feeInCents, 0);
}

/**
 * O maior saque possível agora: o saldo, limitado pelo teto por saque e pelo
 * que ainda cabe hoje. Zero quando nem o mínimo cabe — a tela não sugere um
 * valor que a API vai recusar.
 */
export function withdrawalCeiling(available: number, { policy, today }: WithdrawalPolicy): number {
  if (today.remainingCount === 0) return 0;

  const ceiling = Math.min(available, policy.maxAmountInCents, today.remainingAmountInCents);
  return ceiling >= policy.minAmountInCents ? ceiling : 0;
}

/** A regra em uma frase, para o topo do formulário. */
export function withdrawalTerms({ policy }: WithdrawalPolicy): string {
  return (
    `De ${money(policy.minAmountInCents)} a ${money(policy.maxAmountInCents)} por saque, ` +
    `até ${policy.dailyCountLimit} saques e ${money(policy.dailyAmountLimitInCents)} por dia, ` +
    'sempre dentro do saldo disponível.'
  );
}

/** O que ainda cabe hoje, como o resumo do formulário mostra. */
export function withdrawalTodayLeft({ today }: WithdrawalPolicy): string {
  const count = today.remainingCount === 1 ? '1 saque' : `${today.remainingCount} saques`;
  return `${money(today.remainingAmountInCents)} em ${count}`;
}

function money(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
