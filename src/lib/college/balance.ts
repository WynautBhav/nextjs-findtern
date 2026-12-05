/**
 * One college's bonus ledger, pure (no DB) so the admin college page, the college's own earnings page, the Billing
 * alert and the tests all read the same numbers. Paise. The wallet is the single source: entries of kind incentive
 * (one per completed intern), payout (withdrawn), rollover (moved to the next order) and adjustment (signed).
 * net = accrued + adjustments - withdrawn - rolled over, which is exactly the wallet balance.
 */

export type WalletEntry = {
  id: string;
  kind: string;
  /** Signed paise: credits positive, payouts and rollovers negative. */
  amountMinor: number;
  at: Date;
  internId: string | null;
  internName: string | null;
  role: string | null;
  bandId: string | null;
  /** When the intern's internship was completed (proposals.completion_bonus_at); the entry's time when unknown. */
  completedAt: Date | null;
  /** The college_payouts row a payout debit settles. */
  payoutId?: string | null;
};

export type BonusLine = { id: string; internId: string | null; name: string; role: string | null; bandId: string | null; completedAt: Date; bonusMinor: number };

export type CollegeBalance = {
  accruedMinor: number;
  adjustmentMinor: number;
  withdrawnMinor: number;
  rolledOverMinor: number;
  /** What Findtern owes the college: the wallet balance. */
  netMinor: number;
  /** What the college owes Findtern: unpaid seat batches and open orders. */
  owesFindternMinor: number;
  /** netMinor - owesFindternMinor; negative when the college owes more than it is owed. */
  netAfterOwesMinor: number;
  /** One page of completed interns, newest completion first. */
  interns: BonusLine[];
  internCount: number;
  page: number;
  pages: number;
  per: number;
};

export const BALANCE_PAGE_SIZE = 25;

const sum = (xs: WalletEntry[]) => xs.reduce((s, e) => s + e.amountMinor, 0);
const lineOf = (e: WalletEntry): BonusLine => ({ id: e.id, internId: e.internId, name: e.internName || "Student", role: e.role, bandId: e.bandId, completedAt: e.completedAt ?? e.at, bonusMinor: e.amountMinor });

export function collegeBalanceFrom(input: { entries: WalletEntry[]; owesFindternMinor: number; page?: number; per?: number }): CollegeBalance {
  const { entries } = input;
  const per = Math.max(1, input.per ?? BALANCE_PAGE_SIZE);
  const incentives = entries.filter((e) => e.kind === "incentive");
  const accruedMinor = sum(incentives);
  const adjustmentMinor = sum(entries.filter((e) => e.kind === "adjustment"));
  const withdrawnMinor = 0 - sum(entries.filter((e) => e.kind === "payout"));
  const rolledOverMinor = 0 - sum(entries.filter((e) => e.kind === "rollover"));
  const netMinor = accruedMinor + adjustmentMinor - withdrawnMinor - rolledOverMinor;
  const all = incentives.map(lineOf).sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime());
  const pages = Math.max(1, Math.ceil(all.length / per));
  const page = Math.min(pages, Math.max(1, Math.floor(input.page ?? 1) || 1));
  return {
    accruedMinor, adjustmentMinor, withdrawnMinor, rolledOverMinor, netMinor,
    owesFindternMinor: input.owesFindternMinor,
    netAfterOwesMinor: netMinor - input.owesFindternMinor,
    interns: all.slice((page - 1) * per, page * per),
    internCount: all.length, page, pages, per,
  };
}

export type BreakdownLine = BonusLine & { allocatedMinor: number };

/**
 * Which interns' bonuses a withdrawal of `amountMinor` is made of: earlier payouts and rollovers are taken to have used
 * the oldest bonuses first, and the amount takes the next ones, so the lines always sum to the amount. A bonus only
 * partly used shows its full bonus and the part allocated. Anything not explained by a bonus is one "Other balance" line.
 */
export function payoutBreakdown(input: { entries: WalletEntry[]; amountMinor: number }): BreakdownLine[] {
  const credits = input.entries
    .filter((e) => e.amountMinor > 0 && (e.kind === "incentive" || e.kind === "adjustment"))
    .map((e) => (e.kind === "incentive" ? lineOf(e) : { ...lineOf(e), internId: null, name: "Adjustment" }))
    .sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
  let used = 0 - sum(input.entries.filter((e) => e.amountMinor < 0));
  // An open request is not an entry yet, so nothing of it is in `used`.
  let left = input.amountMinor;
  const lines: BreakdownLine[] = [];
  for (const c of credits) {
    if (left <= 0) break;
    const skip = Math.min(used, c.bonusMinor);
    used -= skip;
    const take = Math.min(c.bonusMinor - skip, left);
    if (take <= 0) continue;
    lines.push({ ...c, allocatedMinor: take });
    left -= take;
  }
  if (left > 0) lines.push({ id: "other", internId: null, name: "Other balance", role: null, bandId: null, completedAt: new Date(0), bonusMinor: left, allocatedMinor: left });
  return lines;
}

/** The Billing alert for an open withdrawal request. */
export function payoutAlertText(collegeName: string, amountMinor: number): string {
  return `College ${collegeName} is expecting a payout of ₹${(amountMinor / 100).toLocaleString("en-IN", { minimumFractionDigits: amountMinor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** How the score band is shown (score before the +1; same bands as the college incentive in wallet.ts). */
export const BAND_LABEL: Record<string, string> = { standard: "Below 6", skilled: "6 to 8", assured: "8 and above" };
