import type { Money } from "./billing/currency.ts";

/**
 * The Intern payouts tiles (legacy admin-payouts.tsx: Paid, Pending, Total, Total records),
 * from the ledger sums `loadPayouts` returns. One place for the arithmetic so the tiles always add up.
 * Every sum is a `Money`: rupees and dollars apart, never one converted total (owner, 1 Dec 2026).
 */
export function ledgerTiles(l: {
  paid: Money;
  bonusPaid: Money;
  pending: Money;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
  total: number;
}) {
  // Legacy "Paid" was every paid payout; the ledger sums stipends and completion bonuses apart, so add them back here.
  const paid: Money = { inr: l.paid.inr + l.bonusPaid.inr, usd: l.paid.usd + l.bonusPaid.usd };
  return {
    paid,
    paidCount: l.paidCount,
    pending: l.pending,
    pendingCount: l.pendingCount,
    failedCount: l.failedCount,
    total: { inr: paid.inr + l.pending.inr, usd: paid.usd + l.pending.usd },
    totalCount: l.total,
    /** Cancelled or any other status: the part of the record count the three counts above do not cover. */
    otherCount: l.total - l.paidCount - l.pendingCount - l.failedCount,
  };
}
