import { z } from "zod";

/**
 * Billing › Employers › Payroll: input rules of PATCH .../payroll/[id]/months/[month] (record the actuals of one month).
 * Pure (no db, no clock): the route passes today's IST day. Dates are IST calendar days "YYYY-MM-DD"; months "YYYY-MM-01".
 */

export const MONTH_PARAM = /^\d{4}-\d{2}-01$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** An actual date may fall at most this many days before the month it belongs to (a timesheet sent early). */
export const EARLY_DAYS = 31;
export const MAX_SALARY_MINOR = 1_000_000_000_000;

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** The IST day `days` after `from`. */
function addDays(from: string, days: number): string {
  return new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "2027-02-01" is a valid month param; "2027-02-15" and "2027-13-01" are not. */
export function isMonthParam(month: string): boolean {
  return MONTH_PARAM.test(month) && isRealDay(month);
}

const dayField = z
  .string()
  .refine(isRealDay, "Use a real date as YYYY-MM-DD")
  .nullable()
  .optional();

export const monthInputSchema = z
  .object({
    timesheetSubmittedOn: dayField,
    employerReceivedOn: dayField,
    candidatePaidOn: dayField,
    salaryPaidMinor: z.number().int().min(0).max(MAX_SALARY_MINOR).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to record" });

export type MonthInput = z.infer<typeof monthInputSchema>;

/** The month must lie between the contract's start month and the current IST month. Null = fine, else the reason. */
export function checkMonthWindow(startDate: string, month: string, today: string): string | null {
  const startMonth = `${startDate.slice(0, 7)}-01`;
  const thisMonth = `${today.slice(0, 7)}-01`;
  if (month < startMonth) return "That month is before the payroll started";
  if (month > thisMonth) return "That month has not started yet";
  return null;
}

/** An actual date cannot be in the future, nor more than EARLY_DAYS before its month. Null = fine, else the reason. */
export function checkActualDate(month: string, date: string, today: string): string | null {
  if (date > today) return "A date in the future cannot be recorded";
  if (date < addDays(month, -EARLY_DAYS)) return "That date is too far before the month";
  return null;
}
