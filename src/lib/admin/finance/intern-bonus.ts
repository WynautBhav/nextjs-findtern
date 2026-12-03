import type { BonusBand } from "../../completion-bonus.ts";

/**
 * Billing › Intern › Completion bonus (owner notebook, 3 Dec 2026): one row per internship hire, from the hire on.
 *
 * Pending: the employer has not marked the internship completed yet (Internship completion: Not completed).
 * Upcoming: completed (proposals.completion_bonus_at, set by the employer's "Mark internship completed"), bonus not paid.
 * Paid: the bonus payout is paid; Paid on and the reference come from that intern_payouts row.
 * The amount is the payout's own once the completion created it (the band at completion); before that it is what the
 * live bands pay for today's score (bonusAmountMinor), the same rule the offer screen shows the intern.
 */
export type BonusStage = "pending" | "upcoming" | "paid";
export const BONUS_STAGE_LABEL: Record<BonusStage, string> = { pending: "Pending", upcoming: "Upcoming", paid: "Paid" };

export type BonusFacts = {
  proposalId: string;
  internId: string;
  name: string;
  email: string | null;
  employerId: string | null;
  company: string | null;
  /** The offer's role title, else the project name. */
  offer: string;
  band: BonusBand | null;
  completed: boolean;
  completedAt: string | null;
  amountMinor: number | null;
  payoutId: string | null;
  payoutStatus: string | null;
  paidAt: string | null;
  reference: string | null;
  /** canPayOut(...) error for the intern, null when their bank details are complete. */
  bankProblem: string | null;
};

export type BonusBoardRow = BonusFacts & { status: BonusStage; canLog: boolean; blocked: string | null };

export function bonusBoardRow(f: BonusFacts): BonusBoardRow {
  const paid = (f.payoutStatus ?? "").toLowerCase() === "paid";
  const status: BonusStage = paid ? "paid" : f.completed || f.payoutId ? "upcoming" : "pending";
  let blocked: string | null = null;
  if (status === "pending") blocked = "Internship not completed yet";
  else if (status === "upcoming") {
    const s = (f.payoutStatus ?? "").toLowerCase();
    if (!f.payoutId) blocked = "No bonus payout was created for this completion";
    else if (s === "failed") blocked = "Last transfer failed: reopen it on Payouts";
    else if (s !== "pending") blocked = "This payout is not open";
    else if (f.bankProblem) blocked = f.bankProblem;
  }
  return { ...f, status, canLog: status === "upcoming" && !blocked, blocked };
}

export const BONUS_REFERENCE_MAX = 64; // payoutPatchSchema's limit
