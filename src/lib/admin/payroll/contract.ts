/**
 * Billing › Employers › Payroll: the shared contract between the loader, the API routes and the screens (owner brief,
 * 4 Dec 2026). Tables: src/lib/db/schema-payroll.ts (drizzle/0069). Pure rules: ./schedule.ts. Loader: ./load.ts.
 * Dates are IST calendar days as "YYYY-MM-DD"; months are "YYYY-MM-01"; money is minor units of `currency`.
 */

export const PAYROLL_CURRENCIES = ["INR", "USD"] as const;
export type PayrollCurrency = (typeof PAYROLL_CURRENCIES)[number];
export const CURRENCY_SYMBOL: Record<PayrollCurrency, string> = { INR: "₹", USD: "$" };

/** Payment state of one leg (employer → us, us → candidate) for one month. */
export type LegStatus = "paid" | "pending" | "overdue";
/** Timesheet SLA of one month: submitted on/before the due day, after it, or not yet (pending / missed). */
export type SlaStatus = "early" | "on_time" | "delayed" | "pending" | "missed";

/** The terms an admin types in the Create / Edit modal (API body, after validation). */
export type PayrollTermsInput = {
  employerId: string;
  candidateId: string;
  currency: PayrollCurrency;
  annualCtcMinor: number;
  /** 12.5 % = 1250. */
  feeBps: number;
  timesheetDay: number;
  employerTransferDay: number;
  candidatePayoutDay: number;
  startDate: string;
};

/** Monthly money split (./schedule.ts `monthlyBreakdown`). salary = round(ctc / 12); fee = round(salary × bps / 10000). */
export type MonthlyBreakdown = { salaryMinor: number; feeMinor: number; totalMinor: number };

/** Tenure for the 12-block bar (./schedule.ts `tenureOf`). monthIndex 1-12 inside `year` (1-based); completed = blocks filled. */
export type Tenure = { year: number; monthIndex: number; completedInYear: number; totalMonths: number };

export type PayrollInvoiceDto = {
  paymentId: string;
  number: string | null;
  totalMinor: number;
  status: "due" | "paid" | "void";
  issuedAt: string;
  dueOn: string;
};

/** One engagement month, with the schedule resolved to real dates and the actuals recorded against it. */
export type PayrollMonthDto = {
  month: string; // YYYY-MM-01
  /** 1-based month number since start (1 = the start month). */
  index: number;
  timesheetDue: string;
  timesheetSubmittedOn: string | null;
  sla: SlaStatus;
  employerDue: string;
  employerReceivedOn: string | null;
  employerStatus: LegStatus;
  candidateDue: string;
  candidatePaidOn: string | null;
  candidateStatus: LegStatus;
  salaryPaidMinor: number | null;
  invoice: PayrollInvoiceDto | null;
  invoiceSentAt: string | null;
  lastFollowUpAt: string | null;
  nudgeCount: number;
};

export type PayrollDto = {
  id: string;
  status: "active" | "inactive";
  employerId: string;
  employerName: string; // company name
  employerEmail: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  currency: PayrollCurrency;
  annualCtcMinor: number;
  feeBps: number;
  timesheetDay: number;
  employerTransferDay: number;
  candidatePayoutDay: number;
  startDate: string;
  deactivatedAt: string | null;
  deactivatedReason: string | null;
  createdAt: string;
  breakdown: MonthlyBreakdown;
  tenure: Tenure;
  /** Last month with a salary paid to the candidate, if any. */
  lastSalaryPaid: { month: string; amountMinor: number; paidOn: string | null } | null;
  /** Start month through the current month (active) or the deactivation month (inactive), newest first. */
  months: PayrollMonthDto[];
};

export type PayrollAlert = {
  key: string;
  payrollId: string;
  tone: "danger" | "warning" | "info";
  /** Plain sentence, e.g. "Timesheet due in 2 days for Asha Rao — submit before the 5th to avoid payout delay". */
  message: string;
  dueOn: string;
};

export type SlaSummary = { early: number; onTime: number; delayed: number; missed: number; pending: number };

export type PayrollOverview = {
  active: PayrollDto[];
  past: PayrollDto[];
  alerts: PayrollAlert[];
  sla: { active: SlaSummary; past: SlaSummary };
  today: string;
};

/** Search results for the Create modal (GET /api/admin/finance/employers/payroll/search). */
export type EmployerOption = { id: string; companyName: string; email: string };
export type CandidateOption = { id: string; name: string; email: string; phone: string | null; photoUrl: string | null };

/** API base. Routes (all admin, `transactions:write` for writes, CSRF via requireMutation):
 *  GET  {BASE}/search?employer=<q>          → { employers: EmployerOption[] }
 *  GET  {BASE}/search?candidateEmail=<email> → { candidate: CandidateOption | null }
 *  POST {BASE}                               → create (PayrollTermsInput) → { id }
 *  PATCH {BASE}/[id]                         → edit terms, or { status: "inactive", reason } to deactivate, { status: "active" } to reactivate
 *  PATCH {BASE}/[id]/months/[month]          → record actuals { timesheetSubmittedOn?, employerReceivedOn?, candidatePaidOn?, salaryPaidMinor? } (null clears)
 *  GET  {BASE}/[id]/months/[month]/invoice   → preview (PayrollInvoicePreview), nothing saved
 *  POST {BASE}/[id]/months/[month]/invoice   → create + email the employer → { paymentId, number }
 *  POST {BASE}/[id]/months/[month]/nudge     → payment reminder email, stamps last_follow_up_at
 *  PDF download: reuse the existing invoice document route for employer_payments manual invoices.
 */
export const PAYROLL_API = "/api/admin/finance/employers/payroll";

export type PayrollInvoicePreview = {
  sellerName: string;
  employer: { companyName: string; email: string; address: string | null; gstin: string | null };
  candidate: { name: string; email: string };
  currency: PayrollCurrency;
  month: string;
  period: { start: string; end: string };
  lines: { label: string; detail?: string; amountMinor: number }[];
  breakdown: MonthlyBreakdown;
  annualCtcMinor: number;
  feeBps: number;
  issueOn: string;
  dueOn: string;
};
