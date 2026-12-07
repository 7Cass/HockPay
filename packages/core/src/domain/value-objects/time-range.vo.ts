/**
 * A half-open `[from, to)` range of instants.
 *
 * The range does not say which timestamp it filters: whoever reads it does
 * (`paidAt` or `createdAt` in the payments port). The risk engine's window and
 * its history are both one of these.
 */
export interface TimeRange {
  from: Date;
  to: Date;
}
