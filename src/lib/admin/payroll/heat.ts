import { heatOf, type Heat, type HeatGuide } from "../heat.ts";
import type { PayrollDto, PayrollMonthDto } from "./contract.ts";

/**
 * Heat on Billing › Employers › Payroll (owner, 5 Dec 2026): which active payroll needs an admin first. It reads only the
 * month statuses the list already shows (employerStatus, candidateStatus, sla), so a "Hot" row is the same one whose
 * badges say Overdue. Past (inactive) payrolls are closed and get null. Every point comes from WEIGHTS, and the guide
 * the page shows is written from the same numbers.
 */
export const WEIGHTS = {
  /** The employer's salary transfer to us is overdue (any month). */
  employerOverdue: 30,
  /** Our salary payout to the candidate is overdue (any month). */
  candidateOverdue: 30,
  /** Plus this much for each day the oldest overdue payment is late, up to LIMITS.lateDays days. */
  perDayLate: 2,
  /** A timesheet, transfer or payout of this month is due today or in the next 3 days and not done. */
  dueIn3Days: 20,
  /** This month's or last month's timesheet was not submitted by its day. */
  timesheetMissed: 15,
  /** Two or more of the last 3 timesheets came in late or not at all. */
  lateHabit: 10,
} as const;

export const LIMITS = { lateDays: 10, recentMonths: 3 } as const;

const DAY = 86_400_000;
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** The oldest month whose leg is overdue, and how many days late it is. */
function oldestOverdue(months: PayrollMonthDto[], leg: "employer" | "candidate", today: string): { month: PayrollMonthDto; late: number } | null {
  let found: PayrollMonthDto | null = null;
  for (const m of months) if ((leg === "employer" ? m.employerStatus : m.candidateStatus) === "overdue" && (!found || m.month < found.month)) found = m;
  if (!found) return null;
  const due = leg === "employer" ? found.employerDue : found.candidateDue;
  return { month: found, late: Math.max(0, dayNumber(today) - dayNumber(due)) };
}

const monthLabel = (month: string) => new Date(`${month}T00:00:00Z`).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });

/** `today` is the India calendar day. */
export function payrollHeat(p: PayrollDto, today: string): Heat | null {
  if (p.status !== "active") return null;
  const W = WEIGHTS;
  let score = 0;
  const why: string[] = [];
  let worstLate = 0;

  const emp = oldestOverdue(p.months, "employer", today);
  if (emp) {
    score += W.employerOverdue;
    worstLate = Math.max(worstLate, emp.late);
    why.push(`${p.employerName} owes ${monthLabel(emp.month.month)} (${days(emp.late)} late)`);
  }
  const cand = oldestOverdue(p.months, "candidate", today);
  if (cand) {
    score += W.candidateOverdue;
    worstLate = Math.max(worstLate, cand.late);
    why.push(`${p.candidateName} not paid for ${monthLabel(cand.month.month)} (${days(cand.late)} late)`);
  }
  if (worstLate > 0) score += W.perDayLate * Math.min(worstLate, LIMITS.lateDays);

  // Newest first: months[0] is this month.
  const current = p.months[0];
  if (current) {
    const soon = (due: string, done: boolean) => !done && dayNumber(due) - dayNumber(today) >= 0 && dayNumber(due) - dayNumber(today) <= 3;
    const next = [
      soon(current.timesheetDue, !!current.timesheetSubmittedOn) ? "timesheet" : "",
      soon(current.employerDue, !!current.employerReceivedOn) ? "transfer" : "",
      soon(current.candidateDue, !!current.candidatePaidOn) ? "payout" : "",
    ].filter(Boolean);
    if (next.length) {
      score += W.dueIn3Days;
      why.push(`${next.join(", ")} due within 3 days`);
    }
  }
  if (p.months.slice(0, 2).some((m) => m.sla === "missed")) {
    score += W.timesheetMissed;
    why.push("timesheet not submitted");
  }
  const recent = p.months.slice(0, LIMITS.recentMonths).filter((m) => m.sla === "delayed" || m.sla === "missed").length;
  if (recent >= 2) {
    score += W.lateHabit;
    why.push(`${recent} of the last ${LIMITS.recentMonths} timesheets late`);
  }
  if (!why.length) why.push("Nothing due in the next 3 days");

  const out = heatOf(score, why);
  return { ...out, why: out.why.charAt(0).toUpperCase() + out.why.slice(1) };
}

const FACTORS: { key: keyof typeof WEIGHTS; label: string; points: string }[] = [
  { key: "employerOverdue", label: "The employer's salary transfer to us is overdue", points: `+${WEIGHTS.employerOverdue}` },
  { key: "candidateOverdue", label: "Our payout to the candidate is overdue", points: `+${WEIGHTS.candidateOverdue}` },
  { key: "perDayLate", label: "Each day the oldest overdue payment is late", points: `+${WEIGHTS.perDayLate} a day, up to ${LIMITS.lateDays} days` },
  { key: "dueIn3Days", label: "This month's timesheet, transfer or payout is due within 3 days", points: `+${WEIGHTS.dueIn3Days}` },
  { key: "timesheetMissed", label: "This or last month's timesheet was not submitted by its day", points: `+${WEIGHTS.timesheetMissed}` },
  { key: "lateHabit", label: `2 or more of the last ${LIMITS.recentMonths} timesheets late or missing`, points: `+${WEIGHTS.lateHabit}` },
];

/** Which weight each guide row shows, in order (for the test that keeps the guide and the score in step). */
export const PAYROLL_HEAT_FACTOR_KEYS = FACTORS.map((f) => f.key);

export const PAYROLL_HEAT_GUIDE: HeatGuide = {
  measures: "Heat shows which payroll to deal with first. A row gets hotter when money is overdue either way, with each day late, as this month's dates get close, and when timesheets come in late.",
  factors: FACTORS.map(({ label, points }) => ({ label, points })),
  noHeat: "Past payrolls: nothing is left to do on them. They show no heat.",
  action: "A hot row usually has money stuck. Chase the employer's transfer first (Months & invoices › Send nudge), then pay the candidate.",
};
