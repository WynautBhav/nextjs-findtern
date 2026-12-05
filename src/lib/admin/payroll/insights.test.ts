import assert from "node:assert/strict";
import { test } from "node:test";

import type { LegStatus, PayrollCurrency, PayrollDto, PayrollMonthDto, SlaStatus } from "./contract.ts";
import { payrollInsightNumbers, slaDecided, slaMonths } from "./insights.ts";

const month = (i: number, sla: SlaStatus, employer: LegStatus, candidate: LegStatus): PayrollMonthDto => ({
  month: `2026-${String(i).padStart(2, "0")}-01`,
  index: i,
  timesheetDue: `2026-${String(i).padStart(2, "0")}-05`,
  timesheetSubmittedOn: null,
  sla,
  employerDue: `2026-${String(i).padStart(2, "0")}-10`,
  employerReceivedOn: null,
  employerStatus: employer,
  candidateDue: `2026-${String(i).padStart(2, "0")}-15`,
  candidatePaidOn: null,
  candidateStatus: candidate,
  salaryPaidMinor: null,
  invoice: null,
  invoiceSentAt: null,
  lastFollowUpAt: null,
  nudgeCount: 0,
});

const SLAS: SlaStatus[] = ["early", "on_time", "delayed", "pending", "missed"];

function payroll(n: number, currency: PayrollCurrency, status: "active" | "inactive", months: PayrollMonthDto[]): PayrollDto {
  return {
    id: `p${n}`, status, employerId: `e${n}`, employerName: `Employer ${n}`, employerEmail: "e@x.test", candidateId: `c${n}`,
    candidateName: `Candidate ${n}`, candidateEmail: "c@x.test", currency, annualCtcMinor: 0, feeBps: 1000, timesheetDay: 5,
    employerTransferDay: 10, candidatePayoutDay: 15, startDate: "2026-01-01", deactivatedAt: null, deactivatedReason: null,
    createdAt: "2026-01-01", breakdown: { salaryMinor: 0, feeMinor: 0, totalMinor: currency === "INR" ? 50_000_00 + n * 100 : 1_000_00 + n },
    tenure: { year: 1, monthIndex: 1, completedInYear: 0, totalMonths: 1 }, lastSalaryPaid: null, months,
  };
}

// 24 active payrolls: even n INR, odd n USD; n % 4 === 0 has an overdue employer leg in an earlier month; n % 6 === 0 an overdue candidate leg.
const active = Array.from({ length: 24 }, (_, n) =>
  payroll(n, n % 2 === 0 ? "INR" : "USD", "active", [
    month(3, SLAS[n % 5], "pending", "pending"),
    month(2, SLAS[(n + 1) % 5], n % 4 === 0 ? "overdue" : "paid", n % 6 === 0 ? "overdue" : "paid"),
    month(1, "on_time", n % 8 === 0 ? "overdue" : "paid", "paid"),
  ]),
);
const past = Array.from({ length: 5 }, (_, n) => payroll(100 + n, "INR", "inactive", [month(1, SLAS[n], "paid", "paid")]));

test("tiles reconcile with the list's own months, and currencies are never summed together", () => {
  const x = payrollInsightNumbers({ active, past });
  assert.equal(x.activeCount, 24);
  const inr = active.filter((p) => p.currency === "INR").reduce((s, p) => s + p.breakdown.totalMinor, 0);
  const usd = active.filter((p) => p.currency === "USD").reduce((s, p) => s + p.breakdown.totalMinor, 0);
  assert.equal(x.billingMinor.INR, inr);
  assert.equal(x.billingMinor.USD, usd);
  assert.ok(x.billingMinor.INR > 0 && x.billingMinor.USD > 0);
  assert.notEqual(x.billingMinor.INR + x.billingMinor.USD, x.billingMinor.INR);
  // Employer overdue: n % 4 === 0 (0,4,...,20 = 6); the n % 8 === 0 ones in month 1 are a subset, so counted once.
  assert.equal(x.pastCount, 5);
  const emp = active.filter((p) => p.months.some((m) => m.employerStatus === "overdue")).map((p) => p.id);
  assert.equal(x.employerOverdue, emp.length);
  assert.equal(x.employerOverdue, 6);
  assert.equal(x.candidateOverdue, 4); // n = 0, 6, 12, 18
});

test("an inactive payroll's overdue legs do not count toward the active tiles", () => {
  const dead = payroll(999, "INR", "inactive", [month(1, "missed", "overdue", "overdue")]);
  const x = payrollInsightNumbers({ active, past: [...past, dead] });
  assert.equal(x.employerOverdue, 6);
  assert.equal(x.candidateOverdue, 4);
});

test("SLA bars: each segment is a count of months, the parts sum to the decided total, pending is left out", () => {
  const x = payrollInsightNumbers({ active, past });
  const all = active.flatMap((p) => p.months);
  assert.equal(x.sla.active.pending + slaDecided(x.sla.active), all.length);
  assert.equal(x.sla.active.early, all.filter((m) => m.sla === "early").length);
  assert.equal(x.sla.active.onTime, all.filter((m) => m.sla === "on_time").length);
  assert.equal(x.sla.active.delayed, all.filter((m) => m.sla === "delayed").length);
  assert.equal(x.sla.active.missed, all.filter((m) => m.sla === "missed").length);
  assert.deepEqual(x.sla.past, { early: 1, onTime: 1, delayed: 1, missed: 1, pending: 1 });
  assert.equal(slaDecided(x.sla.past), 4);
  const good = x.sla.active.early + x.sla.active.onTime;
  assert.equal(x.slaOnTimePct, Math.round((good / slaDecided(x.sla.active)) * 100));
});

test("nothing decided gives a null SLA percentage, not 0% or NaN", () => {
  const x = payrollInsightNumbers({ active: [payroll(1, "INR", "active", [month(1, "pending", "pending", "pending")])], past: [] });
  assert.equal(x.slaOnTimePct, null);
  assert.deepEqual(x.sla.past, { early: 0, onTime: 0, delayed: 0, missed: 0, pending: 0 });
  assert.deepEqual(payrollInsightNumbers({ active: [], past: [] }).billingMinor, { INR: 0, USD: 0 });
});

test("slaMonths: every bucket's list length equals the summary count, for active and past", () => {
  const overview = { active, past, today: "2026-04-02" };
  const x = payrollInsightNumbers(overview);
  const buckets = [
    ["early", "early"],
    ["on_time", "onTime"],
    ["delayed", "delayed"],
    ["missed", "missed"],
    ["pending", "pending"],
  ] as const;
  for (const scope of ["active", "past"] as const) {
    let total = 0;
    for (const [status, key] of buckets) {
      const rows = slaMonths(overview, scope, status);
      assert.equal(rows.length, x.sla[scope][key], `${scope} ${status}`);
      assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
      assert.ok(rows.every((r) => r.scope === scope));
      total += rows.length;
    }
    assert.equal(total, overview[scope].flatMap((p) => p.months).length);
  }
  assert.ok(slaMonths(overview, "active", "delayed").length >= 4);
});

test("slaMonths days: early is negative, late positive, an unsubmitted month counts from today", () => {
  const m = (sla: SlaStatus, submitted: string | null) => ({ ...month(3, sla, "paid", "paid"), timesheetSubmittedOn: submitted });
  const p = payroll(1, "INR", "active", [m("early", "2026-03-03"), m("delayed", "2026-03-08"), m("on_time", "2026-03-05"), m("missed", null)]);
  const o = { active: [p], past: [], today: "2026-03-09" };
  assert.equal(slaMonths(o, "active", "early")[0].days, -2);
  assert.equal(slaMonths(o, "active", "delayed")[0].days, 3);
  assert.equal(slaMonths(o, "active", "on_time")[0].days, 0);
  assert.equal(slaMonths(o, "active", "missed")[0].days, 4);
});
