import { DEFAULT_DAY_HOURS, engagementPeriods, type Period } from "../../employer-timesheets.ts";
import { scheduledMonthlyHours, type WeeklySchedule } from "../../offer.ts";

/**
 * Billing & payments › Intern › Stipend (owner spec, 3 Dec 2026), pure: no DB, no React.
 *
 * Liability, per hired internship, as `months / adjusted total / remaining payable`:
 *   adjusted total = monthly stipend × months − every unpaid-leave deduction logged so far
 *   remaining      = adjusted total − every stipend paid so far
 * A deduction is money Findtern no longer owes, so it leaves the total for good; a month paid in full or in part leaves
 * the remaining. Worked example (Latte, ₹15,000 × 3): Month 1 paid → 3 months / ₹45,000 / ₹30,000; Month 2 paid
 * ₹14,062 after a ₹938 deduction → 3 months / ₹44,062 / ₹15,000.
 *
 * Log a payment: the month's stipend less unpaid absence at the stipend's own hourly rate (monthly stipend ÷ the hours the
 * employer booked a month, e.g. ₹15,000 ÷ 160 = ₹93.75/hr; not the employer's billing rate). Unpaid hours are the absent and leave hours
 * on the approved timesheet beyond the paid leave the employer allows that month. The deduction rounds to the rupee.
 */

/** Fallback monthly hours when an offer gives none at all (the 160h/month model). */
export const HOURS_PER_MONTH = 160;

/** The hours a month the stipend is spread over: the offer's own booked hours (its working week less paid leave). */
export function stipendHoursOf(offer: { monthlyHours: number; weeklySchedule: WeeklySchedule; paidLeavesPerMonth: number }): number {
  if (offer.monthlyHours > 0) return offer.monthlyHours;
  return scheduledMonthlyHours(offer.weeklySchedule, offer.paidLeavesPerMonth) || HOURS_PER_MONTH;
}

export type Liability = { months: number; initialMinor: number; deductionsMinor: number; paidMinor: number; adjustedMinor: number; remainingMinor: number };

export function liabilityOf(input: { months: number; monthlyMinor: number; paidMinor: number; deductionsMinor: number }): Liability {
  const initialMinor = Math.max(0, input.monthlyMinor) * Math.max(0, input.months);
  const deductionsMinor = Math.min(initialMinor, Math.max(0, input.deductionsMinor));
  const adjustedMinor = initialMinor - deductionsMinor;
  return { months: input.months, initialMinor, deductionsMinor, paidMinor: input.paidMinor, adjustedMinor, remainingMinor: Math.max(0, adjustedMinor - input.paidMinor) };
}

/** "Month 2 stipend", the last one "Final month stipend (Month 3)"; a one-month internship is just "Month 1 stipend". */
export function purposeOf(month: number, months: number): string {
  return month >= months && months > 1 ? `Final month stipend (Month ${month})` : `Month ${month} stipend`;
}

export type StipendCalc = {
  monthlyMinor: number;
  /** Paise per hour, unrounded (₹93.75 = 9375). */
  hourlyMinor: number;
  workedHours: number;
  absentHours: number;
  paidLeaveHours: number;
  unpaidHours: number;
  deductionMinor: number;
  netMinor: number;
};

const roundRupee = (minor: number) => Math.round(minor / 100) * 100;

export function stipendCalc(input: { monthlyMinor: number; workedHours: number; absentHours: number; paidLeaveDays: number; hoursPerMonth?: number }): StipendCalc {
  const per = input.hoursPerMonth && input.hoursPerMonth > 0 ? input.hoursPerMonth : HOURS_PER_MONTH;
  const monthlyMinor = Math.max(0, Math.round(input.monthlyMinor));
  const hourlyMinor = monthlyMinor / per;
  const absentHours = Math.max(0, input.absentHours);
  const paidLeaveHours = Math.max(0, input.paidLeaveDays) * DEFAULT_DAY_HOURS;
  const unpaidHours = Math.max(0, absentHours - paidLeaveHours);
  const deductionMinor = Math.min(monthlyMinor, roundRupee(unpaidHours * hourlyMinor));
  return { monthlyMinor, hourlyMinor, workedHours: Math.max(0, input.workedHours), absentHours, paidLeaveHours, unpaidHours, deductionMinor, netMinor: monthlyMinor - deductionMinor };
}

export type SheetDay = { date: string; status: string; hours: number };

/** Month `k`'s window of the internship (1-based), the same periods the timesheets use. Null when `k` is out of range. */
export function monthWindow(startDate: string | null, months: number, k: number): Period | null {
  if (!startDate || k < 1 || k > months) return null;
  return engagementPeriods(startDate, months)[k - 1] ?? null;
}

/** Worked and absent hours of the approved days inside a window: Absent and Leave days count a full day each. */
export function hoursIn(days: readonly SheetDay[], window: Period): { workedHours: number; absentHours: number; days: number } {
  let workedHours = 0;
  let absentHours = 0;
  let count = 0;
  const seen = new Set<string>();
  for (const d of days) {
    if (d.date < window.start || d.date > window.end || seen.has(d.date)) continue;
    seen.add(d.date);
    count += 1;
    workedHours += d.hours;
    if (d.status === "Absent" || d.status === "Leave") absentHours += DEFAULT_DAY_HOURS;
  }
  return { workedHours, absentHours, days: count };
}

/** What a stipend payout stores about how its amount was reached (`raw.stipend`), read back tolerantly. */
export type StipendBreakdown = { month: number; deductionMinor: number; absentHours: number; unpaidHours: number; workedHours: number; hourlyMinor: number; monthlyMinor: number };

export function breakdownOf(raw: unknown): StipendBreakdown | null {
  const s = raw && typeof raw === "object" ? (raw as Record<string, unknown>).stipend : null;
  if (!s || typeof s !== "object") return null;
  const o = s as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { month: num(o.month), deductionMinor: Math.max(0, Math.round(num(o.deductionMinor))), absentHours: num(o.absentHours), unpaidHours: num(o.unpaidHours), workedHours: num(o.workedHours), hourlyMinor: num(o.hourlyMinor), monthlyMinor: num(o.monthlyMinor) };
}
