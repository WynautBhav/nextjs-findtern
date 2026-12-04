import type {
  LegStatus,
  MonthlyBreakdown,
  PayrollAlert,
  PayrollDto,
  PayrollInvoiceDto,
  PayrollMonthDto,
  SlaStatus,
  SlaSummary,
  Tenure,
} from "./contract.ts";
import type { PayrollMonth } from "../../db/schema-payroll.ts";

/** Pure payroll schedule rules: no DB, no clock. `today` is always an IST "YYYY-MM-DD" passed in by the caller. */

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const dayNumber = (day: string) => {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st … */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** The due day of `month` ("YYYY-MM-01"), clamped to the month's last day (31 in February = 28 / 29). */
export function dueDate(month: string, day: number): string {
  const [y, m] = parts(month);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month.slice(0, 7)}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Month starts ("YYYY-MM-01") from the month of `startDate` through the month of `endDateInclusive`. */
export function monthsBetween(startDate: string, endDateInclusive: string): string[] {
  const [sy, sm] = parts(startDate);
  const [ey, em] = parts(endDateInclusive);
  const out: string[] = [];
  for (let i = sy * 12 + sm - 1; i <= ey * 12 + em - 1; i++) {
    out.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`);
  }
  return out;
}

export function monthlyBreakdown(annualCtcMinor: number, feeBps: number): MonthlyBreakdown {
  const salaryMinor = Math.round(annualCtcMinor / 12);
  const feeMinor = Math.round((salaryMinor * feeBps) / 10000);
  return { salaryMinor, feeMinor, totalMinor: salaryMinor + feeMinor };
}

const tenureFor = (totalMonths: number, completed: (monthIndex: number) => number): Tenure => {
  if (totalMonths <= 0) return { year: 1, monthIndex: 1, completedInYear: 0, totalMonths: 0 };
  const monthIndex = ((totalMonths - 1) % 12) + 1;
  return { year: Math.ceil(totalMonths / 12), monthIndex, completedInYear: completed(monthIndex), totalMonths };
};
const monthCount = (startDate: string, to: string) => (to < startDate ? 0 : monthsBetween(startDate, to).length);

/** Active contract: the current month counts as month `monthIndex` but is still running, so it is not completed. */
export function tenureOf(startDate: string, today: string): Tenure {
  return tenureFor(monthCount(startDate, today), (i) => i - 1);
}

/** Past (deactivated) contract: the month it ended in counts as complete. */
export function completedTenure(startDate: string, endDate: string): Tenure {
  return tenureFor(monthCount(startDate, endDate), (i) => i);
}

export function legStatus(due: string, actualOn: string | null, today: string): LegStatus {
  if (actualOn) return "paid";
  return today > due ? "overdue" : "pending";
}

export function slaOf(due: string, submittedOn: string | null, today: string): SlaStatus {
  if (submittedOn) return submittedOn < due ? "early" : submittedOn === due ? "on_time" : "delayed";
  return today > due ? "missed" : "pending";
}

export function summarizeSla(months: { sla: SlaStatus }[]): SlaSummary {
  const out: SlaSummary = { early: 0, onTime: 0, delayed: 0, missed: 0, pending: 0 };
  for (const { sla } of months) {
    if (sla === "on_time") out.onTime++;
    else out[sla]++;
  }
  return out;
}

type MonthRow = Pick<
  PayrollMonth,
  "timesheetSubmittedOn" | "employerReceivedOn" | "candidatePaidOn" | "salaryPaidMinor" | "nudgeCount"
> & { invoiceSentAt: Date | string | null; lastFollowUpAt: Date | string | null };

const iso = (v: Date | string | null | undefined) => (v == null ? null : v instanceof Date ? v.toISOString() : v);

export function buildMonth(
  terms: { timesheetDay: number; employerTransferDay: number; candidatePayoutDay: number },
  row: MonthRow | null,
  month: string,
  index: number,
  today: string,
  invoice: PayrollInvoiceDto | null,
): PayrollMonthDto {
  const timesheetDue = dueDate(month, terms.timesheetDay);
  const employerDue = dueDate(month, terms.employerTransferDay);
  const candidateDue = dueDate(month, terms.candidatePayoutDay);
  const timesheetSubmittedOn = row?.timesheetSubmittedOn ?? null;
  const employerReceivedOn = row?.employerReceivedOn ?? null;
  const candidatePaidOn = row?.candidatePaidOn ?? null;
  return {
    month,
    index,
    timesheetDue,
    timesheetSubmittedOn,
    sla: slaOf(timesheetDue, timesheetSubmittedOn, today),
    employerDue,
    employerReceivedOn,
    employerStatus: legStatus(employerDue, employerReceivedOn, today),
    candidateDue,
    candidatePaidOn,
    candidateStatus: legStatus(candidateDue, candidatePaidOn, today),
    salaryPaidMinor: row?.salaryPaidMinor ?? null,
    invoice,
    invoiceSentAt: iso(row?.invoiceSentAt),
    lastFollowUpAt: iso(row?.lastFollowUpAt),
    nudgeCount: row?.nudgeCount ?? 0,
  };
}

/**
 * What an admin must chase today, for an ACTIVE payroll: any unsettled leg already past due (this or earlier months), plus
 * legs of the current month falling due within `horizonDays`. Danger first, then by due date.
 */
export function alertsFor(p: PayrollDto, today: string, horizonDays = 3): PayrollAlert[] {
  if (p.status !== "active") return [];
  const currentMonth = `${today.slice(0, 7)}-01`;
  const out: PayrollAlert[] = [];
  for (const m of p.months) {
    if (m.month > currentMonth) continue;
    const legs = [
      { leg: "timesheet", done: m.timesheetSubmittedOn, due: m.timesheetDue, soon: (when: string) => `Timesheet due ${when} for ${p.candidateName} — submit before the ${ordinal(Number(m.timesheetDue.slice(8)))} to avoid payout delay`, late: (when: string) => `Timesheet overdue for ${p.candidateName} — was due ${when}` },
      { leg: "employer", done: m.employerReceivedOn, due: m.employerDue, soon: (when: string) => `Salary transfer from ${p.employerName} due ${when} (the ${ordinal(Number(m.employerDue.slice(8)))})`, late: (when: string) => `Salary transfer from ${p.employerName} overdue — was due ${when}` },
      { leg: "candidate", done: m.candidatePaidOn, due: m.candidateDue, soon: (when: string) => `Pay ${p.candidateName} due ${when} (the ${ordinal(Number(m.candidateDue.slice(8)))})`, late: (when: string) => `Pay ${p.candidateName} overdue — was due ${when}` },
    ];
    for (const { leg, done, due, soon, late } of legs) {
      if (done) continue;
      const days = dayNumber(due) - dayNumber(today);
      const key = `${p.id}:${m.month}:${leg}`;
      if (days < 0) {
        const [, mo, d] = parts(due);
        out.push({ key, payrollId: p.id, tone: "danger", message: late(`${d} ${MON[mo - 1]}`), dueOn: due });
      } else if (m.month === currentMonth && days <= horizonDays) {
        const when = days === 0 ? "today" : `in ${days} ${days === 1 ? "day" : "days"}`;
        out.push({ key, payrollId: p.id, tone: "warning", message: soon(when), dueOn: due });
      }
    }
  }
  const rank = (a: PayrollAlert) => (a.tone === "danger" ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.dueOn.localeCompare(b.dueOn) || a.key.localeCompare(b.key));
}
