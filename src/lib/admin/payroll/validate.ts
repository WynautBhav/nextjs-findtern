import { z } from "zod";

/** Request-body schemas for Billing › Employers › Payroll (routes under /api/admin/finance/employers/payroll). Pure, so unit-testable. */

const currency = z.enum(["INR", "USD"]);
/** 12_000_000_000 a year = 1_000_000_000 a month: with a 100 % fee the monthly invoice (2_000_000_000) still fits employer_payments.amount_minor (int32). */
const ctc = z.number().int().min(1).max(12_000_000_000);
const feeBps = z.number().int().min(0).max(10_000);
const dayOfMonth = z.number().int().min(1).max(31);
const id = z.string().trim().min(1).max(64);

/** "2026-02-30" looks like a date but is not. */
function isRealDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const startDate = z.string().refine(isRealDay, "Use a real date (YYYY-MM-DD)");

/** First day of the current IST month, "YYYY-MM-01". */
export function firstOfMonthIst(now: Date = new Date()): string {
  return `${new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 7)}-01`;
}

const terms = {
  currency,
  annualCtcMinor: ctc,
  feeBps,
  timesheetDay: dayOfMonth,
  employerTransferDay: dayOfMonth,
  candidatePayoutDay: dayOfMonth,
  startDate,
};

export const createPayrollSchema = z
  .object({ employerId: id, candidateId: id, ...terms, startDate: startDate.optional() })
  .strict();

const editTermsSchema = z
  .object(terms)
  .partial()
  .strict()
  .refine((o) => Object.keys(o).length > 0, "Nothing to change");
const deactivateSchema = z.object({ status: z.literal("inactive"), reason: z.string().trim().min(3).max(300) }).strict();
const reactivateSchema = z.object({ status: z.literal("active") }).strict();

/** PATCH body: edit terms, deactivate with a reason, or reactivate. Unknown keys (employerId, candidateId, ids, createdBy...) are rejected. */
export const patchPayrollSchema = z.union([deactivateSchema, reactivateSchema, editTermsSchema]);
export type PatchPayrollBody = z.infer<typeof patchPayrollSchema>;

export const employerSearchSchema = z.string().trim().min(2).max(80);
export const candidateEmailSchema = z.string().trim().toLowerCase().email().max(254);

/** Escape LIKE wildcards so "100%" matches literally. */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}
