import type { SortValue } from "../finance/multi-sort.ts";
import type { LegStatus, PayrollCurrency, PayrollDto, PayrollMonthDto } from "./contract.ts";
import { payrollHeat } from "./heat.ts";

/**
 * Filters, facets and sort values of the Billing › Employers › Payroll list (owner, 5 Dec 2026). Pure, no React.
 * The leg rule is the one the Overdue tiles use (`payrollInsightNumbers`): a leg with ANY overdue month, current or earlier,
 * is Overdue and names the oldest such month; otherwise the leg is the current month's. So "Overdue" here and the tile agree.
 */

export type LegKey = "employer" | "candidate";
export type LegView = { status: LegStatus; month: PayrollMonthDto; overdue: boolean };

/** The month the legs are judged on: this month, else the newest recorded one (months arrive newest first). */
export function currentMonth(p: PayrollDto, today: string): PayrollMonthDto | null {
  return p.months.find((m) => m.month === `${today.slice(0, 7)}-01`) ?? p.months[0] ?? null;
}

const legStatusOfMonth = (m: PayrollMonthDto, leg: LegKey): LegStatus => (leg === "employer" ? m.employerStatus : m.candidateStatus);

/** The leg's state for the list: oldest overdue month wins, else the current month; null when nothing is recorded yet. */
export function legView(p: PayrollDto, today: string, leg: LegKey): LegView | null {
  const overdue = [...p.months].reverse().find((m) => legStatusOfMonth(m, leg) === "overdue"); // newest first: the last match is the oldest
  const month = overdue ?? currentMonth(p, today);
  return month ? { status: legStatusOfMonth(month, leg), month, overdue: !!overdue } : null;
}

export type PayrollFilters = {
  employerLeg: LegStatus | "";
  candidateLeg: LegStatus | "";
  currency: PayrollCurrency | "";
  /** "3+" is year 3 and later. */
  tenure: "1" | "2" | "3+" | "";
  employerId: string;
};
export const NO_PAYROLL_FILTERS: PayrollFilters = { employerLeg: "", candidateLeg: "", currency: "", tenure: "", employerId: "" };

export const tenureBucket = (p: PayrollDto): "1" | "2" | "3+" => (p.tenure.year <= 1 ? "1" : p.tenure.year === 2 ? "2" : "3+");

export function filterPayrolls(rows: readonly PayrollDto[], f: PayrollFilters, today: string): PayrollDto[] {
  return rows.filter(
    (p) =>
      (!f.employerLeg || legView(p, today, "employer")?.status === f.employerLeg) &&
      (!f.candidateLeg || legView(p, today, "candidate")?.status === f.candidateLeg) &&
      (!f.currency || p.currency === f.currency) &&
      (!f.tenure || tenureBucket(p) === f.tenure) &&
      (!f.employerId || p.employerId === f.employerId),
  );
}

export const FACET_VALUES = {
  employerLeg: ["paid", "pending", "overdue"],
  candidateLeg: ["paid", "pending", "overdue"],
  currency: ["INR", "USD"],
  tenure: ["1", "2", "3+"],
} as const;
export type FacetKey = keyof typeof FACET_VALUES;

/** Per pill row: `all` and one count per value, each the length of the list that pill opens with the other filters kept. */
export function payrollFacets(rows: readonly PayrollDto[], f: PayrollFilters, today: string): Record<FacetKey, Record<string, number>> {
  const out = {} as Record<FacetKey, Record<string, number>>;
  for (const key of Object.keys(FACET_VALUES) as FacetKey[]) {
    out[key] = { all: filterPayrolls(rows, { ...f, [key]: "" }, today).length };
    for (const v of FACET_VALUES[key]) out[key][v] = filterPayrolls(rows, { ...f, [key]: v }, today).length;
  }
  return out;
}

/** The employers present in `rows`, by name, for the Employer select. */
export function payrollEmployers(rows: readonly PayrollDto[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const p of rows) if (!seen.has(p.employerId)) seen.set(p.employerId, p.employerName);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "en-IN", { sensitivity: "base" }));
}

export const anyFilter = (f: PayrollFilters) => Object.values(f).some(Boolean);

/* ── sort values ─────────────────────────────────────────────────────── */

const LEG_RANK: Record<LegStatus, number> = { overdue: 3, pending: 2, paid: 1 };
const CURRENCY_ORDER: Record<PayrollCurrency, number> = { INR: 0, USD: 1 };

export type PayrollSortKey = "heat" | "employer" | "candidate" | "ctc" | "fee" | "lastPaid" | "employerLeg" | "candidateLeg" | "tenure" | "start" | "ended";

/** One value per sortable column. CTC sorts currency first, then amount (₹ and $ are never compared raw). */
export function payrollSortValues(today: string): Record<PayrollSortKey, (p: PayrollDto) => SortValue> {
  const rank = (p: PayrollDto, leg: LegKey) => {
    const v = legView(p, today, leg);
    return v ? LEG_RANK[v.status] : 0;
  };
  return {
    heat: (p) => payrollHeat(p, today)?.score ?? -1,
    employer: (p) => p.employerName.toLowerCase(),
    candidate: (p) => p.candidateName.toLowerCase(),
    ctc: (p) => CURRENCY_ORDER[p.currency] * 1e14 + p.annualCtcMinor,
    fee: (p) => p.feeBps,
    lastPaid: (p) => (p.lastSalaryPaid ? (p.lastSalaryPaid.paidOn ?? p.lastSalaryPaid.month) : null),
    employerLeg: (p) => rank(p, "employer"),
    candidateLeg: (p) => rank(p, "candidate"),
    tenure: (p) => p.tenure.totalMonths,
    start: (p) => p.startDate,
    ended: (p) => p.deactivatedAt,
  };
}

/** Default order: Active = hottest first (heat.ts), then employer name; Past = latest ended first. */
export const DEFAULT_SORT = {
  // Hottest first (lib/admin/payroll/heat.ts), then by employer.
  active: [{ key: "heat", dir: "desc" }, { key: "employer", dir: "asc" }],
  past: [{ key: "ended", dir: "desc" }],
} as const;
