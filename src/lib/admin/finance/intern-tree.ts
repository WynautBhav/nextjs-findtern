import { addMoney, NO_MONEY, sumMoney, type Money } from "../billing/currency.ts";
import type { StudentCohort } from "../billing/cohorts.ts";
import type { BandId, PricingConfig } from "../../pricing-config.ts";
import { formatMoney } from "../../format.ts";

/**
 * Billing & payments › Intern › Dashboard (owner sketch 4, 2 Dec 2026): who signed up, how their activation fee was
 * settled, and, for the paid ones, where they were hired and what that hire brought in. Pure: no DB, no React.
 *
 * Every student lands in exactly one fee group (Billing's `classifyStudent`), so the groups always sum to the signed-up
 * total. "Same as above": the hire breakdown is the same function for any paid group, so the scope switch re-roots it.
 */

/** The four branches of the sketch. A 100% waiver code is a promo code, so "waived" joins "promo". */
export const FEE_GROUPS = ["full", "promo", "college", "unpaid"] as const;
export type FeeGroup = (typeof FEE_GROUPS)[number];
export const FEE_GROUP_LABEL: Record<FeeGroup, string> = { full: "Paid full fee", promo: "Promo code pay", college: "College associated", unpaid: "Not paid" };

/** Which paid students the hire breakdown counts: all of them, or one fee group. */
export const TREE_SCOPES = ["paid", "full", "promo", "college"] as const;
export type TreeScope = (typeof TREE_SCOPES)[number];
export const TREE_SCOPE_LABEL: Record<TreeScope, string> = { paid: "Everyone who paid", full: "Paid the full fee", promo: "Promo code", college: "College associated" };

export const BAND_LABEL: Record<BandId, string> = { standard: "Espresso", skilled: "Cappuccino", assured: "Latte" };
/** The Findtern Score each band covers (pricing-config bands: 0–6, 6–8, 8+). */
export const BAND_RANGE: Record<BandId, string> = { standard: "0–6", skilled: "6–8", assured: "8+" };
const BANDS: BandId[] = ["standard", "skilled", "assured"];

export const groupOf = (c: StudentCohort): FeeGroup => (c === "waived" ? "promo" : c);

export type TreeHire = {
  proposalId: string;
  internId: string;
  /** Internship, a full-time hire (consultancy fee), or a USD full-time hire whose payroll Findtern runs. */
  track: "internship" | "fulltime" | "payroll";
  /** The offer's price band; null when the offer never stored the score it was priced on. */
  band: BandId | null;
  /** Hiring fee (internship) or consultancy fee (full time) received on paid orders, in the order's own currency. */
  fee: Money;
  /** False when no paid order recorded a fee for this hire (older orders): "not on file", not a ₹0 charge. */
  feeOnFile: boolean;
  /** Payroll: the management fee on paid payroll invoices (the invoice less the salary passed through). */
  payrollFee: Money;
  /* Detail for the dashboard's pop-ups (owner spec, 3 Dec 2026); optional so the counts never depend on them. */
  /** The score the band comes from: the offer's own, else the candidate's current Findtern Score. */
  score?: number | null;
  company?: string;
  role?: string;
  hiredAt?: string | null;
  /** Full time: where the hire came from and its fee rate (8.33% standard, 1% from a college virtual drive). */
  channel?: "standard" | "campus" | null;
  feeRatePct?: number | null;
  ctc?: Money;
  /** Internship: what the company paid for the internship months so far (the stipend side of the hire), in the offer currency. */
  stipendReceived?: Money;
};

export type TreeInput = {
  students: readonly { id: string; cohort: StudentCohort; name?: string; email?: string | null; phone?: string | null; signedUpAt?: string | null }[];
  hires: readonly TreeHire[];
  /** Stipend paid out to each intern (₹ paise), completed payouts only. */
  stipendPaidInr: ReadonlyMap<string, number>;
};

export type TreeBand = { id: BandId | null; label: string; count: number };
export type InternTree = {
  signedUp: number;
  groups: { key: FeeGroup; label: string; count: number; waived?: number }[];
  scope: TreeScope;
  /** Students in the scope (the "Paid" node). */
  paid: number;
  /** Per track: students (the flow out of "Paid") and their hires (one student can be hired more than once). */
  internship: { students: number; hires: number; bands: TreeBand[]; hiringFee: Money; feeNotOnFile: number; stipendInr: number };
  fulltime: { students: number; hires: number; consultancyFee: Money; feeNotOnFile: number };
  payroll: { students: number; hires: number; payrollFee: Money };
  /** Students in the scope with at least one hire. */
  hired: number;
  /** Hires in the scope over every track (one student hired twice counts twice): internship + full time + payroll. */
  hires: number;
  /** Students in the scope with no hire yet. */
  notHired: number;
  /** Hires whose student is in no paid group (settled outside the app): counted nowhere above, shown as a note. */
  outsideScope: number;
};

export function internTree(input: TreeInput, scope: TreeScope = "paid"): InternTree {
  const counts: Record<FeeGroup, number> = { full: 0, promo: 0, college: 0, unpaid: 0 };
  let waived = 0;
  const groupOfStudent = new Map<string, FeeGroup>();
  for (const s of input.students) {
    const g = groupOf(s.cohort);
    counts[g] += 1;
    if (s.cohort === "waived") waived += 1;
    groupOfStudent.set(s.id, g);
  }
  const inScope = (internId: string) => {
    const g = groupOfStudent.get(internId);
    return g !== undefined && g !== "unpaid" && (scope === "paid" || g === scope);
  };
  const paidAnywhere = (internId: string) => {
    const g = groupOfStudent.get(internId);
    return g !== undefined && g !== "unpaid";
  };

  const hires = input.hires.filter((h) => inScope(h.internId));
  const intern = hires.filter((h) => h.track === "internship");
  const ft = hires.filter((h) => h.track === "fulltime");
  const pr = hires.filter((h) => h.track === "payroll");

  const bandCount = new Map<BandId | null, number>();
  for (const h of intern) bandCount.set(h.band, (bandCount.get(h.band) ?? 0) + 1);
  const bands: TreeBand[] = BANDS.map((id) => ({ id, label: BAND_LABEL[id], count: bandCount.get(id) ?? 0 }));
  // The loader falls back to the candidate's current score, so this is only a candidate who has none at all.
  if (bandCount.get(null)) bands.push({ id: null, label: "No score yet", count: bandCount.get(null)! });

  // Stipend: once per intern, however many internships they were hired on.
  const internsOnInternship = new Set(intern.map((h) => h.internId));
  const stipendInr = [...internsOnInternship].reduce((n, id) => n + (input.stipendPaidInr.get(id) ?? 0), 0);

  const hired = new Set(hires.map((h) => h.internId));
  const students = (list: TreeHire[]) => new Set(list.map((h) => h.internId)).size;
  const notOnFile = (list: TreeHire[]) => list.filter((h) => !h.feeOnFile).length;
  const paid = scope === "paid" ? counts.full + counts.promo + counts.college : counts[scope];

  return {
    signedUp: input.students.length,
    groups: FEE_GROUPS.map((key) => ({ key, label: FEE_GROUP_LABEL[key], count: counts[key], ...(key === "promo" && waived ? { waived } : {}) })),
    scope,
    paid,
    internship: { students: students(intern), hires: intern.length, bands, hiringFee: intern.reduce((m, h) => sumMoney(m, h.fee), NO_MONEY), feeNotOnFile: notOnFile(intern), stipendInr },
    // Every full-time hire pays the one-time consulting fee; a USD payroll hire pays it too, before the monthly payroll fee.
    fulltime: { students: students(ft), hires: ft.length, consultancyFee: [...ft, ...pr].reduce((m, h) => sumMoney(m, h.fee), NO_MONEY), feeNotOnFile: notOnFile([...ft, ...pr]) },
    payroll: { students: students(pr), hires: pr.length, payrollFee: pr.reduce((m, h) => sumMoney(m, h.payrollFee), NO_MONEY) },
    hired: hired.size,
    hires: hires.length,
    notHired: paid - hired.size,
    outsideScope: scope === "paid" ? input.hires.filter((h) => !paidAnywhere(h.internId)).length : 0,
  };
}

/** Money of one currency as a Money value (for loaders adding order amounts). */
export const moneyOf = (amountMinor: number | null | undefined, currency: string | null | undefined): Money => addMoney(NO_MONEY, amountMinor, currency);

/** The band hiring fee as the dashboard names it ("₹5,000"), from the pricing config; undefined when it cannot be read. */
export function hiringFeeLabel(config: Pick<PricingConfig, "bands"> | null): string | undefined {
  const fee = config?.bands.find((b) => b.id === "standard")?.hireFeeInrMinor;
  return fee ? formatMoney(fee, "INR", { zeroLabel: false }) : undefined;
}
