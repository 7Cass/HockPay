/** The gross and the fee of a payment, or of several, and what was refunded of each. */
export interface RefundableAmounts {
  amount: number;
  fee: number;
  refundedAmount: number;
  /** The part of the fee given back with the refunds. */
  refundedFee: number;
}

export interface ReleaseAmounts {
  amount: number;
  fee: number;
  netAmount: number;
}

/**
 * What a Liberacao moves to `available`, pure: the net without what was already
 * refunded, each refund giving its part of the fee back. The release and the
 * next release the balance announces read the same account from here.
 */
export function releaseAmounts(input: RefundableAmounts): ReleaseAmounts {
  const amount = input.amount - input.refundedAmount;
  const fee = input.fee - input.refundedFee;
  return { amount, fee, netAmount: amount - fee };
}
