/**
 * The Intern payouts tiles (legacy admin-payouts.tsx: Paid, Pending, Total INR, Total records),
 * from the ledger sums `loadPayouts` returns. One place for the arithmetic so the tiles always add up.
 */
export function ledgerTiles(l: {
  paidMinor: number;
  bonusPaidMinor: number;
  pendingMinor: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
  total: number;
}) {
  // Legacy "Paid" was every paid payout; the ledger sums stipends and completion bonuses apart, so add them back here.
  const paidMinor = l.paidMinor + l.bonusPaidMinor;
  return {
    paidMinor,
    paidCount: l.paidCount,
    pendingMinor: l.pendingMinor,
    pendingCount: l.pendingCount,
    failedCount: l.failedCount,
    totalMinor: paidMinor + l.pendingMinor,
    total: l.total,
    /** Cancelled or any other status: the part of `total` the three counts above do not cover. */
    otherCount: l.total - l.paidCount - l.pendingCount - l.failedCount,
  };
}
