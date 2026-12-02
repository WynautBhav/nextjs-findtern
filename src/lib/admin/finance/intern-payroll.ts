import { PAYROLL_FEE_USD_MINOR } from "../../checkout.ts";
import type { DraftLineDto } from "../payroll-view.ts";
import { istMonthKey } from "../revenue.ts";

/**
 * Billing & payments › Intern › Payroll (full time), pure (no DB, no React): one row per full-time hire on a USD payroll
 * offer (Findtern runs the payroll: it bills the company monthly in dollars and pays the candidate in rupees). The page and
 * its strip read `payrollRows` / `payrollStrip`, so the figures cannot differ. Invoices and fees are $ (cents), salary paid
 * to the candidate is ₹ (paise); the two are never added together.
 */

export type PayrollInvoiceFact = {
  status: "due" | "paid" | "void";
  periodStart: string;
  periodEnd: string;
  totalMinor: number;
  /** The salary line of the invoice, passed through to the candidate: not Findtern's fee. */
  passThroughMinor: number;
  issuedAt: string | null;
};
export type PayrollHire = {
  proposalId: string;
  internId: string;
  internName: string;
  internEmail: string | null;
  company: string;
  annualCtcMinor: number | null;
  invoices: PayrollInvoiceFact[];
  /** Paid payroll payouts to the candidate, ₹. */
  salary: { amountMinor: number; paidAt: string | null }[];
  /** The oldest approved period with no invoice yet, with its prefilled lines (what "Prepare invoice" opens with). */
  draft: { start: string; end: string; lines: DraftLineDto[] } | null;
};

export const INVOICE_STATUS_LABEL = { due: "Issued", paid: "Paid", void: "Void" } as const;
/** `2026-11-30` → "Nov 2026". */
export const monthLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export type PayrollRow = {
  proposalId: string;
  internId: string;
  internName: string;
  internEmail: string | null;
  company: string;
  /** CTC / 12, $; null when the offer has no CTC. */
  monthlyMinor: number | null;
  /** The monthly payroll fee, $. */
  feeMinor: number;
  lastInvoice: { month: string; status: PayrollInvoiceFact["status"] } | null;
  /** Every invoice that is not void, $. */
  invoicedMinor: number;
  /** Paid invoices less the salary passed through, $. */
  feesReceivedMinor: number;
  salaryPaidMinor: number;
  lastSalaryPaidAt: string | null;
  draft: PayrollHire["draft"];
};

const live = (i: PayrollInvoiceFact) => i.status !== "void";

const matching = (hires: readonly PayrollHire[], q: string) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return hires.filter((h) => {
    const hay = `${h.internName} ${h.internEmail ?? ""} ${h.company}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
};

export function payrollRows(hires: readonly PayrollHire[], q = ""): PayrollRow[] {
  return matching(hires, q)
    .map((h): PayrollRow => {
      // Latest period first; for one period a live invoice beats a voided one.
      const last = [...h.invoices].sort((a, b) => b.periodStart.localeCompare(a.periodStart) || Number(live(b)) - Number(live(a)))[0];
      const paidDays = h.salary.map((s) => s.paidAt).filter((d): d is string => Boolean(d)).sort();
      return {
        proposalId: h.proposalId,
        internId: h.internId,
        internName: h.internName,
        internEmail: h.internEmail,
        company: h.company,
        monthlyMinor: h.annualCtcMinor ? Math.round(h.annualCtcMinor / 12) : null,
        feeMinor: PAYROLL_FEE_USD_MINOR,
        lastInvoice: last ? { month: monthLabel(last.periodEnd), status: last.status } : null,
        invoicedMinor: h.invoices.filter(live).reduce((n, i) => n + i.totalMinor, 0),
        feesReceivedMinor: h.invoices.filter((i) => i.status === "paid").reduce((n, i) => n + Math.max(0, i.totalMinor - i.passThroughMinor), 0),
        salaryPaidMinor: h.salary.reduce((n, s) => n + s.amountMinor, 0),
        lastSalaryPaidAt: paidDays.at(-1) ?? null,
        draft: h.draft,
      };
    });
}

/** Payroll hires, what was invoiced in the current India month ($), fees received ($) and salary paid out (₹), over the hires the search keeps. */
export function payrollStrip(hires: readonly PayrollHire[], now: Date = new Date(), q = "") {
  const month = istMonthKey(now);
  const rows = payrollRows(hires, q);
  return {
    hires: rows.length,
    invoicedThisMonthMinor: matching(hires, q).flatMap((h) => h.invoices).filter((i) => live(i) && i.issuedAt && istMonthKey(i.issuedAt) === month).reduce((n, i) => n + i.totalMinor, 0),
    feesReceivedMinor: rows.reduce((n, r) => n + r.feesReceivedMinor, 0),
    salaryPaidMinor: rows.reduce((n, r) => n + r.salaryPaidMinor, 0),
  };
}
