import { InvalidWithdrawalAmountError } from '../../domain/errors/invalid-withdrawal-amount.error';
import { WithdrawalLimitExceededError } from '../../domain/errors/withdrawal-limit-exceeded.error';

export interface WithdrawalPolicyLimits {
  feeInCents: number;
  minAmountInCents: number;
  maxAmountInCents: number;
  dailyAmountLimitInCents: number;
  dailyCountLimit: number;
}

/** O que a conta ja pediu de saque hoje -- ver `readWithdrawalDailyUsage`. */
export interface WithdrawalDailyUsage {
  requestedAmountInCents: number;
  requestedCount: number;
}

/** O dia da conta diante da regra: quanto ja pediu e quanto ainda cabe. */
export interface WithdrawalDailyAllowance extends WithdrawalDailyUsage {
  remainingAmountInCents: number;
  remainingCount: number;
}

export interface WithdrawalPolicyValidationInput {
  amountInCents: number;
  dailyAmountAlreadyRequested: number;
  dailyCountAlreadyRequested: number;
}

export class WithdrawalPolicy {
  static readonly defaults: WithdrawalPolicyLimits = {
    feeInCents: 199,
    minAmountInCents: 1000,
    maxAmountInCents: 500000,
    dailyAmountLimitInCents: 1000000,
    dailyCountLimit: 10,
  };

  constructor(private readonly limits = WithdrawalPolicy.defaults) {}

  /**
   * A regra como as telas a leem. Elas avisam antes com estes numeros, e quem
   * decide continua sendo `validate`: nenhuma tela guarda copia da regra.
   */
  get rules(): WithdrawalPolicyLimits {
    return { ...this.limits };
  }

  /**
   * Quanto ainda cabe hoje, com a mesma conta que `validate` faz ao recusar:
   * um saque que cabe aqui nao e recusado por limite diario, e um que nao cabe
   * e.
   */
  dailyAllowance(usage: WithdrawalDailyUsage): WithdrawalDailyAllowance {
    return {
      ...usage,
      remainingAmountInCents: Math.max(
        this.limits.dailyAmountLimitInCents - usage.requestedAmountInCents,
        0,
      ),
      remainingCount: Math.max(this.limits.dailyCountLimit - usage.requestedCount, 0),
    };
  }

  calculate(amountInCents: number): {
    feeInCents: number;
    netAmountInCents: number;
  } {
    this.validateAmount(amountInCents);

    return {
      feeInCents: this.limits.feeInCents,
      netAmountInCents: amountInCents - this.limits.feeInCents,
    };
  }

  validate(input: WithdrawalPolicyValidationInput): void {
    this.validateAmount(input.amountInCents);

    if (
      input.dailyAmountAlreadyRequested + input.amountInCents >
      this.limits.dailyAmountLimitInCents
    ) {
      throw new WithdrawalLimitExceededError(
        `Daily withdrawal amount limit exceeded (${this.limits.dailyAmountLimitInCents} cents)`,
      );
    }

    if (input.dailyCountAlreadyRequested + 1 > this.limits.dailyCountLimit) {
      throw new WithdrawalLimitExceededError(
        `Daily withdrawal count limit exceeded (${this.limits.dailyCountLimit})`,
      );
    }
  }

  private validateAmount(amountInCents: number): void {
    if (!Number.isInteger(amountInCents)) {
      throw new InvalidWithdrawalAmountError('Withdrawal amount must be an integer in cents');
    }

    if (amountInCents < this.limits.minAmountInCents) {
      throw new InvalidWithdrawalAmountError(
        `Withdrawal amount must be at least ${this.limits.minAmountInCents} cents`,
      );
    }

    if (amountInCents > this.limits.maxAmountInCents) {
      throw new InvalidWithdrawalAmountError(
        `Withdrawal amount cannot exceed ${this.limits.maxAmountInCents} cents`,
      );
    }

    if (amountInCents <= this.limits.feeInCents) {
      throw new InvalidWithdrawalAmountError(
        'Withdrawal amount must be greater than the withdrawal fee',
      );
    }
  }
}
