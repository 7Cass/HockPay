/**
 * How the ledger moves each balance bucket in a period, pure.
 *
 * The dashboard compares one period with the one before it. The repository only
 * sums `netAmount` per transaction type in the period; which type moves which
 * bucket, and in which direction, is a ledger rule and lives here.
 *
 * Every sum arrives as a positive amount: a refund or a withdrawal that took
 * money out is written with a positive `netAmount`, and the sign comes from
 * this rule.
 */

/** Sum of `netAmount` per transaction type in the period. */
export interface LedgerMovementByType {
  paymentReceived: number;
  paymentReleased: number;
  refundDeducted: number;
  withdrawalSent: number;
  withdrawalReversed: number;
  disputeOpened: number;
  disputeWon: number;
  feeCharged: number;
}

export interface BalanceMovement {
  available: number;
  pending: number;
}

/**
 * Pending grows by what was received. Available grows by what was released,
 * by withdrawals that failed and came back and by Disputas won, and shrinks by
 * refunds, withdrawals sent, amounts held by a Disputa and fees charged.
 *
 * `NEGATIVE_COMPENSATED` is not here: it only tells how much of a release
 * covered a negative balance, and the release already moved the money
 * (docs/adr/0015). A lost Disputa is not here either: it leaves `blocked`, and
 * the amount had already left `available` when the Disputa opened.
 */
export function balanceMovementFromLedger(movement: LedgerMovementByType): BalanceMovement {
  return {
    available:
      movement.paymentReleased -
      movement.refundDeducted -
      movement.withdrawalSent +
      movement.withdrawalReversed -
      movement.disputeOpened -
      movement.feeCharged +
      movement.disputeWon,
    pending: movement.paymentReceived,
  };
}
