import type {
  WithdrawalDailyAllowance,
  WithdrawalPolicyLimits,
} from '@hockpay/core';

/**
 * GET /withdrawals/policy -- a regra de saque e o dia da conta da sessao.
 *
 * `policy` e a regra inteira, em centavos; `today` e o que a conta ja pediu
 * hoje e o que ainda cabe. As telas avisam antes com isto; quem recusa
 * continua sendo o `POST /withdrawals`, com a mesma regra.
 */
export interface WithdrawalPolicyResponseDto {
  policy: WithdrawalPolicyLimits;
  today: WithdrawalDailyAllowance;
}
