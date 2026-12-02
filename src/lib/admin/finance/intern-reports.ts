import type { CsvColumn } from "../csv.ts";
import { inDateRange } from "../invoice-rows.ts";
import { istDayKey, istMonthKey } from "../revenue.ts";
import type { FeeRow } from "./candidates.ts";
import { feeDate } from "./intern-invoices.ts";

/**
 * Billing & payments › Intern › Reports: the intern side's money by India month. Pure (no DB, no React). Fees are the same
 * rows the Invoices tab lists (`invoicedFees`, dated by `feeDate`), cut by the same `inDateRange`, so a month here is the
 * sum of the invoices there for those dates. The chart, the table and the CSV all read `internReport`.
 */

export const MAX_REPORT_MONTHS = 24;

export type ReportRange = { from: string; to: string; months: string[]; clamped: boolean };

const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : null);
const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthKey = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const monthsBetween = (a: string, b: string): string[] => Array.from({ length: Math.max(0, monthIndex(b) - monthIndex(a) + 1) }, (_, k) => monthKey(monthIndex(a) + k));

/** `?from` / `?to` (India days), else the year to today (12 India months); never more than 24 months (the last 24 of the range, `clamped`). */
export function reportRange(p: Record<string, string | undefined>, now: Date): ReportRange {
  const today = istDayKey(now)!;
  let to = day(p.to) ?? today;
  let from = day(p.from) ?? `${monthKey(monthIndex(to.slice(0, 7)) - 11)}-01`;
  if (from > to) [from, to] = [to, from];
  let months = monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const clamped = months.length > MAX_REPORT_MONTHS;
  if (clamped) {
    months = months.slice(-MAX_REPORT_MONTHS);
    from = `${months[0]}-01`;
  }
  return { from, to, months, clamped };
}

export type ReportEvent = { at: string | null; minor: number };
export type PayoutEvent = ReportEvent & { kind: "stipend" | "completion_bonus" | "payroll" };
export type ReportInput = { fees: readonly FeeRow[]; refunds: readonly ReportEvent[]; payouts: readonly PayoutEvent[] };

export type ReportRow = {
  /** `YYYY-MM`, or "total". */
  month: string;
  /** Activation fees received, GST included. */
  feesMinor: number;
  /** The GST inside those fees. */
  gstMinor: number;
  promoMinor: number;
  refundsMinor: number;
  stipendMinor: number;
  bonusMinor: number;
  payrollMinor: number;
  /** Fees received less refunds and everything paid out. */
  netMinor: number;
};

const blank = (month: string): ReportRow => ({ month, feesMinor: 0, gstMinor: 0, promoMinor: 0, refundsMinor: 0, stipendMinor: 0, bonusMinor: 0, payrollMinor: 0, netMinor: 0 });
const PAYOUT_FIELD = { stipend: "stipendMinor", completion_bonus: "bonusMinor", payroll: "payrollMinor" } as const;

export function internReport(input: ReportInput, range: ReportRange): { rows: ReportRow[]; total: ReportRow } {
  const rows = range.months.map(blank);
  const at = (when: string | null) => (when && inDateRange(when, range.from, range.to) ? rows.find((r) => r.month === istMonthKey(when)) : undefined);
  for (const f of input.fees) {
    const r = at(feeDate(f));
    if (!r) continue;
    r.feesMinor += f.amountMinor;
    r.gstMinor += f.gst.cgstMinor + f.gst.sgstMinor + f.gst.igstMinor;
    r.promoMinor += f.promo.discountMinor;
  }
  for (const e of input.refunds) {
    const r = at(e.at);
    if (r) r.refundsMinor += e.minor;
  }
  for (const e of input.payouts) {
    const r = at(e.at);
    if (r) r[PAYOUT_FIELD[e.kind]] += e.minor;
  }
  const total = blank("total");
  for (const r of rows) {
    r.netMinor = r.feesMinor - r.refundsMinor - r.stipendMinor - r.bonusMinor - r.payrollMinor;
    for (const k of Object.keys(total) as (keyof ReportRow)[]) if (k !== "month") total[k] += r[k] as number;
  }
  return { rows, total };
}

/* ── labels and columns ──────────────────────────────────────────────── */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" -> "Nov 2026". */
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

export const REPORT_KEYS = ["month", "fees", "gst", "promo", "refunds", "stipend", "bonus", "payroll", "net"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
export const REPORT_HEADERS: Record<ReportKey, string> = {
  month: "Month",
  fees: "Activation fees received",
  gst: "Of which GST",
  promo: "Promo discount given",
  refunds: "Refunds to students",
  stipend: "Stipends paid",
  bonus: "Completion bonuses paid",
  payroll: "Payroll salary paid",
  net: "Net",
};
const FIELD: Record<Exclude<ReportKey, "month">, keyof ReportRow> = {
  fees: "feesMinor", gst: "gstMinor", promo: "promoMinor", refunds: "refundsMinor", stipend: "stipendMinor", bonus: "bonusMinor", payroll: "payrollMinor", net: "netMinor",
};
/** A figure of a row, in minor units. */
export const reportFigure = (r: ReportRow, k: Exclude<ReportKey, "month">) => r[FIELD[k]] as number;

const major = (minor: number) => (minor / 100).toFixed(2);
export const reportCsvColumns = (): CsvColumn<ReportRow>[] =>
  REPORT_KEYS.map((k) => ({ header: REPORT_HEADERS[k], value: (r) => (k === "month" ? (r.month === "total" ? "Total" : monthName(r.month)) : major(reportFigure(r, k))) }));
