import { candidateInrMinor } from "./candidate-money.ts";

/**
 * Intern billing › Dashboard › Candidate success & earnings ledger (owner spec, 3 Dec 2026). Pure: no DB, no React.
 *
 * One row per candidate hired through Findtern, and one line per engagement:
 *  - internship: every stipend paid on that internship plus its completion bonus (money in the candidate's hands);
 *  - payroll (a USD full-time hire Findtern runs payroll for): the salary paid out so far, never the CTC;
 *  - direct (an Indian full-time placement): its annual CTC, labelled Direct placement CTC;
 *  - unlinked: a stipend or bonus whose internship is not on file, so the total still adds up.
 * The total is the sum of the lines, by construction (the test holds it). Candidate money is rupees only (₹100 = $1).
 */

export type LedgerPerson = { id: string; name: string; email: string | null; phone: string | null };
export type LedgerHire = {
  proposalId: string;
  internId: string;
  company: string;
  role: string;
  track: "internship" | "payroll" | "direct";
  months: number;
  startDate: string | null;
  /** completion_bonus_at is set: the internship was completed (completeInternship, the one rule). */
  completed: boolean;
  annualCtcMinor: number | null;
  /** An internship whose offer carries no stipend: ₹0 earned is right, not missing. */
  unpaid?: boolean;
  /** The offer's currency; the CTC is read in rupees at ₹100 = $1 like every candidate figure. */
  currency?: string | null;
};
export type LedgerPayout = { id: string; internId: string; proposalId: string | null; kind: "stipend" | "completion_bonus" | "payroll"; amountMinor: number; currency: string | null; paidAt: string | null; reference: string | null };
export type LedgerInput = { people: readonly LedgerPerson[]; hires: readonly LedgerHire[]; payouts: readonly LedgerPayout[] };

export type LedgerLine = {
  kind: "internship" | "payroll" | "direct" | "unlinked";
  proposalId: string | null;
  company: string | null;
  role: string | null;
  months: number;
  startDate: string | null;
  completed: boolean;
  unpaid: boolean;
  /** Internship: stipend and bonus paid; payroll: salary paid; direct: the annual CTC. */
  valueMinor: number;
  stipendMinor: number;
  bonusMinor: number;
  payouts: { id: string; kind: LedgerPayout["kind"]; amountMinor: number; paidAt: string | null; reference: string | null }[];
};
export type LedgerStatus = "payroll" | "placed" | "interning" | "completed";
export type LedgerRow = LedgerPerson & {
  internId: string;
  internships: number;
  internshipsCompleted: number;
  fullTimeOffers: number;
  status: LedgerStatus;
  lastPayoutAt: string | null;
  totalMinor: number;
  lines: LedgerLine[];
};

export const LEDGER_STATUS_LABEL: Record<LedgerStatus, string> = { payroll: "On payroll", placed: "Placed full time", interning: "Interning", completed: "Internships done" };
export const LEDGER_LINE_LABEL: Record<LedgerLine["kind"], string> = { internship: "Internship stipend", payroll: "Managed payroll", direct: "Direct placement CTC", unlinked: "Paid, internship not on file" };

const ORDER: Record<LedgerLine["kind"], number> = { internship: 0, payroll: 1, direct: 2, unlinked: 3 };

export function candidateLedger(input: LedgerInput): LedgerRow[] {
  const person = new Map(input.people.map((p) => [p.id, p]));
  const hiresOf = Map.groupBy(input.hires, (h) => h.internId);
  const payoutsOf = Map.groupBy(input.payouts, (p) => p.internId);
  const rows: LedgerRow[] = [];
  for (const [internId, hires] of hiresOf) {
    const p = person.get(internId);
    if (!p) continue;
    const pays = (payoutsOf.get(internId) ?? []).map((x) => ({ ...x, amountMinor: candidateInrMinor(x.amountMinor, x.currency) }));
    const byHire = new Set(hires.map((h) => h.proposalId));
    const lines: LedgerLine[] = hires.map((h) => {
      const mine = h.track === "direct" ? [] : pays.filter((x) => x.proposalId === h.proposalId);
      const sum = (k: LedgerPayout["kind"]) => mine.filter((x) => x.kind === k).reduce((n, x) => n + x.amountMinor, 0);
      const stipendMinor = sum("stipend");
      const bonusMinor = sum("completion_bonus");
      const valueMinor = h.track === "direct" ? candidateInrMinor(h.annualCtcMinor ?? 0, h.currency ?? "INR") : stipendMinor + bonusMinor + sum("payroll");
      return {
        kind: h.track, proposalId: h.proposalId, company: h.company, role: h.role, months: h.months, startDate: h.startDate, completed: h.completed, unpaid: Boolean(h.unpaid),
        valueMinor, stipendMinor, bonusMinor,
        payouts: mine.map((x) => ({ id: x.id, kind: x.kind, amountMinor: x.amountMinor, paidAt: x.paidAt, reference: x.reference })),
      };
    });
    const stray = pays.filter((x) => !x.proposalId || !byHire.has(x.proposalId));
    if (stray.length) {
      const sum = (k: LedgerPayout["kind"]) => stray.filter((x) => x.kind === k).reduce((n, x) => n + x.amountMinor, 0);
      lines.push({
        kind: "unlinked", proposalId: null, company: null, role: null, months: 0, startDate: null, completed: false, unpaid: false,
        valueMinor: stray.reduce((n, x) => n + x.amountMinor, 0), stipendMinor: sum("stipend"), bonusMinor: sum("completion_bonus"),
        payouts: stray.map((x) => ({ id: x.id, kind: x.kind, amountMinor: x.amountMinor, paidAt: x.paidAt, reference: x.reference })),
      });
    }
    lines.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.startDate ?? "").localeCompare(b.startDate ?? ""));
    const internships = hires.filter((h) => h.track === "internship");
    const fullTime = hires.filter((h) => h.track !== "internship");
    const status: LedgerStatus = fullTime.some((h) => h.track === "payroll") ? "payroll" : fullTime.length ? "placed" : internships.some((h) => !h.completed) ? "interning" : "completed";
    const lastPayoutAt = pays.reduce<string | null>((m, x) => (x.paidAt && (!m || x.paidAt > m) ? x.paidAt : m), null);
    rows.push({
      ...p, internId, internships: internships.length, internshipsCompleted: internships.filter((h) => h.completed).length, fullTimeOffers: fullTime.length,
      status, lastPayoutAt, totalMinor: lines.reduce((n, l) => n + l.valueMinor, 0), lines,
    });
  }
  return rows.sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name));
}

export const LEDGER_FILTERS = ["all", "fulltime", "payroll", "direct", "internship_only", "under_50k", "50k_5l", "over_5l"] as const;
export type LedgerFilter = (typeof LEDGER_FILTERS)[number];
export const LEDGER_FILTER_LABEL: Record<LedgerFilter, string> = {
  all: "Everyone", fulltime: "Has a full-time offer", payroll: "Managed payroll", direct: "Direct placement", internship_only: "Internships only",
  under_50k: "Under ₹50,000", "50k_5l": "₹50,000 to ₹5,00,000", over_5l: "₹5,00,000 and more",
};
const RUPEE = 100;
/** Earnings brackets for the filter (₹50 thousand and ₹5 lakh), not prices. */
const LOW_MINOR = 50 * 1000 * RUPEE;
const HIGH_MINOR = 5 * 100 * 1000 * RUPEE;
export function ledgerFilter(r: LedgerRow, f: LedgerFilter): boolean {
  switch (f) {
    case "fulltime": return r.fullTimeOffers > 0;
    case "payroll": return r.lines.some((l) => l.kind === "payroll");
    case "direct": return r.lines.some((l) => l.kind === "direct");
    case "internship_only": return r.fullTimeOffers === 0;
    case "under_50k": return r.totalMinor < LOW_MINOR;
    case "50k_5l": return r.totalMinor >= LOW_MINOR && r.totalMinor < HIGH_MINOR;
    case "over_5l": return r.totalMinor >= HIGH_MINOR;
    default: return true;
  }
}
