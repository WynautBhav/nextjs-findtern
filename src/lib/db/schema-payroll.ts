import { sql } from "drizzle-orm";
import { bigint, check, date, index, integer, pgTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";

/**
 * Billing › Employers › Payroll (drizzle/0069, owner brief 4 Dec 2026): an engagement where Findtern runs the payroll of a
 * candidate placed with an employer. The employer wires the salary plus a consulting fee to Findtern each month; Findtern
 * pays the candidate. Created by an admin (employer picked by name, candidate by email); `status` "inactive" moves it to
 * Past Payroll, nothing is deleted. Money is in minor units of `currency` (paise / cents).
 */
export const payrolls = pgTable("payrolls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  /** users.id of the candidate (role intern), resolved from their email. */
  candidateId: varchar("candidate_id").notNull(),
  currency: text("currency").notNull(),
  annualCtcMinor: bigint("annual_ctc_minor", { mode: "number" }).notNull(),
  /** Consulting fee in basis points of the monthly salary: 12.5 % = 1250. */
  feeBps: integer("fee_bps").notNull(),
  /** Day of month 1-31 (clamped to the month's last day in short months). */
  timesheetDay: integer("timesheet_day").notNull(),
  employerTransferDay: integer("employer_transfer_day").notNull(),
  candidatePayoutDay: integer("candidate_payout_day").notNull(),
  /** First day of month 1 of the contract (IST calendar date). Tenure months and years count from here. */
  startDate: date("start_date", { mode: "string" }).notNull(),
  status: text("status").notNull().default("active"),
  deactivatedAt: timestamp("deactivated_at"),
  deactivatedReason: text("deactivated_reason"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  payrollsEmployerIdx: index("payrolls_employer_id_idx").on(t.employerId),
  payrollsCandidateIdx: index("payrolls_candidate_id_idx").on(t.candidateId),
  // One active payroll per employer + candidate (the routes check first; this is the backstop).
  payrollsOneActive: uniqueIndex("payrolls_one_active_per_pair").on(t.employerId, t.candidateId).where(sql`${t.status} = 'active'`),
  payrollsStatusCheck: check("payrolls_status_check", sql`${t.status} IN ('active','inactive')`),
  payrollsCurrencyCheck: check("payrolls_currency_check", sql`${t.currency} IN ('INR','USD')`),
  payrollsCtcCheck: check("payrolls_ctc_check", sql`${t.annualCtcMinor} > 0`),
  payrollsFeeCheck: check("payrolls_fee_check", sql`${t.feeBps} >= 0 AND ${t.feeBps} <= 10000`),
  payrollsDaysCheck: check(
    "payrolls_days_check",
    sql`${t.timesheetDay} BETWEEN 1 AND 31 AND ${t.employerTransferDay} BETWEEN 1 AND 31 AND ${t.candidatePayoutDay} BETWEEN 1 AND 31`,
  ),
}));

export type Payroll = typeof payrolls.$inferSelect;

/**
 * One row per payroll per calendar month (`month` = first day, "YYYY-MM-01"): the actual dates against the schedule,
 * the salary paid to the candidate, and the invoice sent to the employer for that month. Rows are created lazily (the
 * first time an admin records something or issues the invoice); a month without a row has nothing recorded yet.
 * The invoice itself is an `employer_payments` manual-invoice row (`invoice_payment_id`), so it also lists in Invoices.
 */
export const payrollMonths = pgTable("payroll_months", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  payrollId: varchar("payroll_id").notNull(),
  month: date("month", { mode: "string" }).notNull(),
  timesheetSubmittedOn: date("timesheet_submitted_on", { mode: "string" }),
  employerReceivedOn: date("employer_received_on", { mode: "string" }),
  candidatePaidOn: date("candidate_paid_on", { mode: "string" }),
  salaryPaidMinor: bigint("salary_paid_minor", { mode: "number" }),
  invoicePaymentId: varchar("invoice_payment_id"),
  invoiceSentAt: timestamp("invoice_sent_at"),
  lastFollowUpAt: timestamp("last_follow_up_at"),
  nudgeCount: integer("nudge_count").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  payrollMonthsUnique: uniqueIndex("payroll_months_payroll_month_unique").on(t.payrollId, t.month),
  payrollMonthsSalaryCheck: check("payroll_months_salary_check", sql`${t.salaryPaidMinor} IS NULL OR ${t.salaryPaidMinor} >= 0`),
}));

export type PayrollMonth = typeof payrollMonths.$inferSelect;
