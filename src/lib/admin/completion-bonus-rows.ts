import { BONUS_LABEL } from "./pricing-draft.ts";
import type { BonusBand } from "../completion-bonus.ts";

/**
 * The "Completion bonuses" list on /admin/payouts: one row per internship that earned a bonus (its proposal has
 * `completion_bonus_at`, the rule `completeInternship` sets) or already has a bonus payout. Pure: the loader runs the SQL.
 * Bonuses are always paid in INR (the manual log refuses anything else), so the money here is paise of INR.
 */
export type BonusStatus = "not_created" | "pending" | "paid" | "failed";

export type BonusRow = {
  proposalId: string;
  internId: string;
  internName: string;
  internEmail: string | null;
  internPhone?: string | null;
  employerId: string | null;
  companyName: string | null;
  projectName: string | null;
  /** When the internship completed (proposals.completion_bonus_at). */
  completedAt: Date | null;
  /** Score band the amount was set from; null while no payout row exists (the score has since gone up). */
  bandId: BonusBand | null;
  amountMinor: number | null;
  payoutId: string | null;
  payoutStatus: string | null;
  referenceId: string | null;
  paidAt: Date | null;
};

/** No payout row: Not created. Paid and failed as stored; anything else (pending, cancelled) is still owed. */
export function bonusStatusOf(payoutStatus: string | null | undefined): BonusStatus {
  if (!payoutStatus) return "not_created";
  const s = payoutStatus.toLowerCase();
  return s === "paid" ? "paid" : s === "failed" ? "failed" : "pending";
}

export const BONUS_STATUS_LABEL: Record<BonusStatus, string> = { not_created: "Not created", pending: "Pending", paid: "Paid", failed: "Failed" };

/** "Eligible, not paid" is every row that is not paid yet (not created, pending or failed). */
export const BONUS_FILTERS = ["all", "owed", "paid"] as const;
export type BonusFilter = (typeof BONUS_FILTERS)[number];

export const bonusBandLabel = (id: BonusBand | null) => (id ? BONUS_LABEL[id] : null);

export function filterBonuses(rows: BonusRow[], filter: BonusFilter, q: string): BonusRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (words.length) {
      const hay = `${r.internName} ${r.internEmail ?? ""} ${r.companyName ?? ""} ${r.projectName ?? ""}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    const paid = bonusStatusOf(r.payoutStatus) === "paid";
    return filter === "paid" ? paid : filter === "owed" ? !paid : true;
  });
}

/** The tiles, from the same rows as the list. */
export function bonusTotals(rows: BonusRow[]) {
  const t = { owedCount: 0, owedMinor: 0, paidCount: 0, paidMinor: 0, notCreatedCount: 0, total: rows.length };
  for (const r of rows) {
    const s = bonusStatusOf(r.payoutStatus);
    if (s === "paid") {
      t.paidCount += 1;
      t.paidMinor += r.amountMinor ?? 0;
    } else {
      t.owedCount += 1;
      t.owedMinor += r.amountMinor ?? 0;
      if (s === "not_created") t.notCreatedCount += 1;
    }
  }
  return t;
}
