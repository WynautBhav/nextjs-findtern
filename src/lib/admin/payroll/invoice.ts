import type { MonthlyBreakdown } from "./contract.ts";

/**
 * Billing › Employers › Payroll: the pure parts of the monthly invoice and the payment reminder (no DB, no clock).
 * The invoice itself is the existing manual-invoice row (`employer_payments`, raw.kind = manual_invoice); see the routes under
 * api/admin/finance/employers/payroll/[id]/months/[month].
 */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-01" → "Dec 2026". */
export const monthLabel = (month: string): string => `${MON[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`;

/** First and last day of the calendar month "YYYY-MM-01". */
export function monthPeriod(month: string): { start: string; end: string } {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return { start: month, end: `${month.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

/** 1250 → "12.5%", 1000 → "10%", 1275 → "12.75%". */
export const feeLabel = (feeBps: number): string => `${Number((feeBps / 100).toFixed(2))}%`;

export type InvoiceLine = { label: string; detail?: string; amountMinor: number };

/** The two lines of the month's invoice: the salary passed through, and Findtern's consulting fee (left out when the fee is zero). */
export function invoiceLines(b: Pick<MonthlyBreakdown, "salaryMinor" | "feeMinor">, feeBps: number, month: string): InvoiceLine[] {
  const lines: InvoiceLine[] = [{ label: `Salary for ${monthLabel(month)}`, amountMinor: b.salaryMinor }];
  if (b.feeMinor > 0) lines.push({ label: `Consulting fee ${feeLabel(feeBps)}`, detail: monthLabel(month), amountMinor: b.feeMinor });
  return lines;
}

/** At least this long between two reminders (and after the invoice itself, which counts as the first follow-up). */
export const NUDGE_GAP_MS = 10 * 60_000;

/** Whole minutes still to wait before the next reminder is allowed; 0 when it can go now. */
export function nudgeWaitMinutes(lastFollowUpAt: Date | null, now: Date): number {
  if (!lastFollowUpAt) return 0;
  const left = lastFollowUpAt.getTime() + NUDGE_GAP_MS - now.getTime();
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** Whole days past the due day (both IST "YYYY-MM-DD"); 0 on or before it. */
export function daysOverdue(dueOn: string, today: string): number {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000);
  return days > 0 ? days : 0;
}
