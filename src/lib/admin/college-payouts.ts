/**
 * Money paid out to colleges: a college's withdrawal of its placement incentives
 * (`college_payouts`; status requested | paid | rejected | failed). Pure helpers, so the tab and its CSV agree.
 * A "requested" withdrawal is what staff see as Pending.
 */
export type CollegePayoutRow = {
  id: string;
  collegeId: string;
  collegeName: string;
  amountMinor: number;
  status: string;
  referenceId: string | null;
  notes: string | null;
  paidAt: Date | null;
  createdAt: Date | null;
};

export const COLLEGE_PAYOUT_STATUS_FILTERS = ["pending", "paid", "rejected", "failed"] as const;

const isPending = (s: string) => s === "requested";

export function collegePayoutStatusLabel(status: string): string {
  return isPending(status) ? "Pending" : status.replace(/^./, (c) => c.toUpperCase());
}

export function filterCollegePayouts(rows: CollegePayoutRow[], f: { q?: string; status?: string }): CollegePayoutRow[] {
  const words = (f.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.status && (f.status === "pending" ? !isPending(r.status) : r.status !== f.status)) return false;
    const hay = `${r.collegeName} ${r.referenceId ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Paid + Pending are money; rejected and failed requests moved nothing and are not summed. */
export function collegePayoutTotals(rows: CollegePayoutRow[]) {
  let paidMinor = 0, paidCount = 0, pendingMinor = 0, pendingCount = 0;
  for (const r of rows) {
    if (r.status === "paid") { paidMinor += r.amountMinor; paidCount++; }
    else if (isPending(r.status)) { pendingMinor += r.amountMinor; pendingCount++; }
  }
  return { paidMinor, paidCount, pendingMinor, pendingCount, totalMinor: paidMinor + pendingMinor, total: rows.length, otherCount: rows.length - paidCount - pendingCount };
}
