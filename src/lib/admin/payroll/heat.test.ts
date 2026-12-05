import assert from "node:assert/strict";
import { test } from "node:test";

import { LIMITS, PAYROLL_HEAT_FACTOR_KEYS, PAYROLL_HEAT_GUIDE, payrollHeat, WEIGHTS } from "./heat.ts";
import type { PayrollDto, PayrollMonthDto } from "./contract.ts";

const TODAY = "2026-12-05";

const month = (m: string, over: Partial<PayrollMonthDto> = {}): PayrollMonthDto => ({
  month: m,
  index: 1,
  timesheetDue: m.replace(/01$/, "05"),
  timesheetSubmittedOn: m.replace(/01$/, "04"),
  sla: "early",
  employerDue: m.replace(/01$/, "06"),
  employerReceivedOn: m.replace(/01$/, "06"),
  employerStatus: "paid",
  candidateDue: m.replace(/01$/, "10"),
  candidatePaidOn: m.replace(/01$/, "10"),
  candidateStatus: "paid",
  salaryPaidMinor: 100,
  invoice: null,
  invoiceSentAt: null,
  lastFollowUpAt: null,
  nudgeCount: 0,
  ...over,
});

const payroll = (months: PayrollMonthDto[], over: Partial<PayrollDto> = {}): PayrollDto =>
  ({ id: "p", status: "active", employerName: "Acme", candidateName: "Asha Rao", months, ...over }) as PayrollDto;

// A calm December: nothing due within 3 days (all December dates are past 8 Dec), everything earlier done.
const calmDec = () => month("2026-12-01", { timesheetDue: "2026-12-20", timesheetSubmittedOn: null, sla: "pending", employerDue: "2026-12-21", employerReceivedOn: null, employerStatus: "pending", candidateDue: "2026-12-25", candidatePaidOn: null, candidateStatus: "pending" });

test("every weight is in the guide once, and each guide row shows its weight", () => {
  assert.deepEqual([...PAYROLL_HEAT_FACTOR_KEYS].sort(), Object.keys(WEIGHTS).sort());
  PAYROLL_HEAT_FACTOR_KEYS.forEach((k, i) => assert.match(PAYROLL_HEAT_GUIDE.factors[i].points, new RegExp(`^\\+${WEIGHTS[k]}\\b`)));
});

test("past payrolls have no heat", () => {
  assert.equal(payrollHeat(payroll([calmDec()], { status: "inactive" }), TODAY), null);
});

test("a payroll with nothing due is calm with score 0", () => {
  const h = payrollHeat(payroll([calmDec(), month("2026-11-01")]), TODAY)!;
  assert.equal(h.score, 0);
  assert.equal(h.level, "calm");
});

test("both legs overdue for November, 25 days late: hot, and the score adds up as the guide says", () => {
  const nov = month("2026-11-01", { employerReceivedOn: null, employerStatus: "overdue", employerDue: "2026-11-06", candidatePaidOn: null, candidateStatus: "overdue", candidateDue: "2026-11-10" });
  const h = payrollHeat(payroll([calmDec(), nov]), TODAY)!;
  // 30 + 30 + 2 × min(29, 10)
  assert.equal(h.score, WEIGHTS.employerOverdue + WEIGHTS.candidateOverdue + WEIGHTS.perDayLate * LIMITS.lateDays);
  assert.equal(h.level, "hot");
  assert.match(h.why, /Acme owes Nov \(29 days late\)/);
  assert.match(h.why, /Asha Rao not paid for Nov/);
});

test("due within 3 days and a missed timesheet add their points", () => {
  const dec = month("2026-12-01", { timesheetDue: "2026-12-07", timesheetSubmittedOn: null, sla: "pending", employerDue: "2026-12-20", employerReceivedOn: null, employerStatus: "pending", candidateDue: "2026-12-25", candidatePaidOn: null, candidateStatus: "pending" });
  const nov = month("2026-11-01", { timesheetSubmittedOn: null, sla: "missed" });
  const oct = month("2026-10-01", { sla: "delayed" });
  const h = payrollHeat(payroll([dec, nov, oct]), TODAY)!;
  assert.equal(h.score, WEIGHTS.dueIn3Days + WEIGHTS.timesheetMissed + WEIGHTS.lateHabit);
  assert.equal(h.level, "warm");
  assert.match(h.why, /^Timesheet due within 3 days/);
});

test("20+ payrolls: scores stay within 0-100 and levels follow the score", () => {
  for (let i = 0; i < 24; i++) {
    const late = i % 2 === 0;
    const nov = month("2026-11-01", late ? { employerReceivedOn: null, employerStatus: "overdue", candidatePaidOn: null, candidateStatus: "overdue", sla: "missed", timesheetSubmittedOn: null } : {});
    const h = payrollHeat(payroll([calmDec(), nov, month("2026-10-01", { sla: late ? "delayed" : "early" })]), TODAY)!;
    assert.ok(h.score >= 0 && h.score <= 100);
    assert.equal(h.level, h.score >= 70 ? "hot" : h.score >= 40 ? "warm" : "calm");
  }
});
