import type { PayrollCurrency, PayrollDto, PayrollOverview, SlaStatus, SlaSummary } from "./contract.ts";

/** The five tile figures and the two SLA bars, all from `PayrollDto.months` (the list's own rows), so they reconcile with it. */
export type PayrollInsightNumbers = {
  activeCount: number;
  pastCount: number;
  /** Monthly billing of the active payrolls, per currency in minor units: INR and USD are never added together. */
  billingMinor: Record<PayrollCurrency, number>;
  /** Active payrolls with at least one month whose employer transfer is overdue (current or an earlier month). */
  employerOverdue: number;
  /** Active payrolls with at least one month whose candidate payout is overdue. */
  candidateOverdue: number;
  /** Early + on time, over everything decided (pending left out), for active payrolls; null when nothing is decided yet. */
  slaOnTimePct: number | null;
  sla: { active: SlaSummary; past: SlaSummary };
};

const slaOf = (list: PayrollDto[]): SlaSummary => {
  const out: SlaSummary = { early: 0, onTime: 0, delayed: 0, missed: 0, pending: 0 };
  for (const p of list) {
    for (const m of p.months) {
      if (m.sla === "on_time") out.onTime++;
      else out[m.sla]++;
    }
  }
  return out;
};

/** Everything decided: all outcomes but pending. */
export const slaDecided = (s: SlaSummary) => s.early + s.onTime + s.delayed + s.missed;

export function payrollInsightNumbers(overview: Pick<PayrollOverview, "active" | "past">): PayrollInsightNumbers {
  const billingMinor: Record<PayrollCurrency, number> = { INR: 0, USD: 0 };
  for (const p of overview.active) billingMinor[p.currency] += p.breakdown.totalMinor;
  const sla = { active: slaOf(overview.active), past: slaOf(overview.past) };
  const decided = slaDecided(sla.active);
  return {
    activeCount: overview.active.length,
    pastCount: overview.past.length,
    billingMinor,
    employerOverdue: overview.active.filter((p) => p.months.some((m) => m.employerStatus === "overdue")).length,
    candidateOverdue: overview.active.filter((p) => p.months.some((m) => m.candidateStatus === "overdue")).length,
    slaOnTimePct: decided === 0 ? null : Math.round(((sla.active.early + sla.active.onTime) / decided) * 100),
    sla,
  };
}

/** One timesheet month behind a clicked SLA segment. Plain strings and numbers, so it crosses to a client component. */
export type SlaMonthRow = {
  id: string;
  employer: string;
  candidate: string;
  /** "YYYY-MM-01" */
  month: string;
  due: string;
  submitted: string | null;
  /** Submitted minus due, in days (negative = early). For a month not yet submitted: today minus due (positive = overdue, negative = still to come). */
  days: number;
  scope: "active" | "past";
};

const dayNumber = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

/** Exactly the months counted in `slaOf(...)[sla]` for that scope: the list behind a bar segment, from the same `months`. */
export function slaMonths(overview: Pick<PayrollOverview, "active" | "past" | "today">, scope: "active" | "past", sla: SlaStatus): SlaMonthRow[] {
  const rows: SlaMonthRow[] = [];
  for (const p of overview[scope]) {
    for (const m of p.months) {
      if (m.sla !== sla) continue;
      rows.push({
        id: `${p.id}:${m.month}`,
        employer: p.employerName,
        candidate: p.candidateName,
        month: m.month,
        due: m.timesheetDue,
        submitted: m.timesheetSubmittedOn,
        days: dayNumber(m.timesheetSubmittedOn ?? overview.today) - dayNumber(m.timesheetDue),
        scope,
      });
    }
  }
  return rows;
}
