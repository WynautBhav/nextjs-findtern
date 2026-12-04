import assert from "node:assert/strict";
import { test } from "node:test";

import type { PayrollDto, PayrollMonthDto } from "./contract.ts";
import {
  alertsFor,
  buildMonth,
  completedTenure,
  dueDate,
  legStatus,
  monthlyBreakdown,
  monthsBetween,
  ordinal,
  slaOf,
  summarizeSla,
  tenureOf,
} from "./schedule.ts";

test("dueDate clamps the day to the month's last day (Feb, leap year, 30-day months)", () => {
  assert.equal(dueDate("2026-02-01", 31), "2026-02-28");
  assert.equal(dueDate("2028-02-01", 31), "2028-02-29");
  assert.equal(dueDate("2028-02-01", 29), "2028-02-29");
  assert.equal(dueDate("2026-04-01", 31), "2026-04-30");
  assert.equal(dueDate("2026-01-01", 31), "2026-01-31");
  assert.equal(dueDate("2026-12-01", 5), "2026-12-05");
});

test("ordinal handles 1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 23rd 31st", () => {
  const got = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal);
  assert.deepEqual(got, ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st"]);
});

test("monthsBetween runs from the start month through the end month across a year", () => {
  assert.deepEqual(monthsBetween("2026-11-17", "2027-02-03"), ["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
  assert.deepEqual(monthsBetween("2026-05-01", "2026-05-31"), ["2026-05-01"]);
  assert.deepEqual(monthsBetween("2026-05-01", "2026-04-30"), []);
  assert.equal(monthsBetween("2025-01-01", "2026-12-31").length, 24);
});

test("monthlyBreakdown rounds salary and fee at 12.5 %", () => {
  // 10,00,000 rupees = 100_000_000 paise; /12 = 8_333_333.33 -> 8_333_333; fee 12.5 % = 1_041_666.625 -> 1_041_667
  assert.deepEqual(monthlyBreakdown(100_000_000, 1250), { salaryMinor: 8_333_333, feeMinor: 1_041_667, totalMinor: 9_375_000 });
  // exact halves round up: 6 / 12 -> 0.5 -> 1
  assert.equal(monthlyBreakdown(6, 0).salaryMinor, 1);
  assert.deepEqual(monthlyBreakdown(1_200_000, 0), { salaryMinor: 100_000, feeMinor: 0, totalMinor: 100_000 });
});

test("tenureOf: start month is month 1 and active, so nothing is completed yet", () => {
  assert.deepEqual(tenureOf("2026-03-01", "2026-03-20"), { year: 1, monthIndex: 1, completedInYear: 0, totalMonths: 1 });
  assert.deepEqual(tenureOf("2026-03-01", "2026-08-02"), { year: 1, monthIndex: 6, completedInYear: 5, totalMonths: 6 });
});

test("tenureOf: month 12 is the last of year 1, month 13 starts year 2", () => {
  assert.deepEqual(tenureOf("2026-01-01", "2026-12-31"), { year: 1, monthIndex: 12, completedInYear: 11, totalMonths: 12 });
  assert.deepEqual(tenureOf("2026-01-01", "2027-01-01"), { year: 2, monthIndex: 1, completedInYear: 0, totalMonths: 13 });
  assert.deepEqual(tenureOf("2025-01-01", "2026-12-04"), { year: 2, monthIndex: 12, completedInYear: 11, totalMonths: 24 });
  assert.deepEqual(tenureOf("2025-01-01", "2027-01-04"), { year: 3, monthIndex: 1, completedInYear: 0, totalMonths: 25 });
});

test("tenureOf: today before the start is year 1 with nothing done", () => {
  assert.deepEqual(tenureOf("2026-06-01", "2026-05-31"), { year: 1, monthIndex: 1, completedInYear: 0, totalMonths: 0 });
});

test("completedTenure counts the end month as complete", () => {
  assert.deepEqual(completedTenure("2026-01-01", "2026-04-10"), { year: 1, monthIndex: 4, completedInYear: 4, totalMonths: 4 });
  assert.deepEqual(completedTenure("2026-01-01", "2027-01-10"), { year: 2, monthIndex: 1, completedInYear: 1, totalMonths: 13 });
});

test("legStatus: paid beats overdue, overdue only after the due day", () => {
  assert.equal(legStatus("2026-12-05", "2026-12-09", "2026-12-10"), "paid");
  assert.equal(legStatus("2026-12-05", null, "2026-12-05"), "pending");
  assert.equal(legStatus("2026-12-05", null, "2026-12-06"), "overdue");
  assert.equal(legStatus("2026-12-05", null, "2026-12-01"), "pending");
});

test("slaOf covers all five states", () => {
  assert.equal(slaOf("2026-12-05", "2026-12-03", "2026-12-10"), "early");
  assert.equal(slaOf("2026-12-05", "2026-12-05", "2026-12-10"), "on_time");
  assert.equal(slaOf("2026-12-05", "2026-12-07", "2026-12-10"), "delayed");
  assert.equal(slaOf("2026-12-05", null, "2026-12-06"), "missed");
  assert.equal(slaOf("2026-12-05", null, "2026-12-05"), "pending");
});

test("summarizeSla counts each state", () => {
  const sla = ["early", "early", "on_time", "delayed", "missed", "pending", "pending", "pending"] as const;
  assert.deepEqual(summarizeSla(sla.map((s) => ({ sla: s }))), { early: 2, onTime: 1, delayed: 1, missed: 1, pending: 3 });
  assert.deepEqual(summarizeSla([]), { early: 0, onTime: 0, delayed: 0, missed: 0, pending: 0 });
});

const terms = { timesheetDay: 5, employerTransferDay: 10, candidatePayoutDay: 15 };

test("buildMonth resolves due dates and statuses from the payroll days", () => {
  const m = buildMonth(
    terms,
    {
      timesheetSubmittedOn: "2026-11-04",
      employerReceivedOn: null,
      candidatePaidOn: null,
      salaryPaidMinor: null,
      invoiceSentAt: new Date("2026-11-02T05:00:00Z"),
      lastFollowUpAt: null,
      nudgeCount: 2,
    },
    "2026-11-01",
    3,
    "2026-11-12",
    null,
  );
  assert.equal(m.timesheetDue, "2026-11-05");
  assert.equal(m.employerDue, "2026-11-10");
  assert.equal(m.candidateDue, "2026-11-15");
  assert.equal(m.sla, "early");
  assert.equal(m.employerStatus, "overdue");
  assert.equal(m.candidateStatus, "pending");
  assert.equal(m.index, 3);
  assert.equal(m.nudgeCount, 2);
  assert.equal(m.invoiceSentAt, "2026-11-02T05:00:00.000Z");
  assert.equal(m.invoice, null);
});

test("buildMonth without a row has nothing recorded", () => {
  const m = buildMonth({ ...terms, timesheetDay: 31 }, null, "2026-02-01", 1, "2026-02-10", null);
  assert.equal(m.timesheetDue, "2026-02-28");
  assert.equal(m.sla, "pending");
  assert.equal(m.nudgeCount, 0);
  assert.equal(m.salaryPaidMinor, null);
  assert.equal(m.invoiceSentAt, null);
});

// Build a 22-month active payroll (Jan 2025 .. Oct 2026), everything settled except what the cases override.
const TODAY = "2026-10-04";
function payroll(overrides: { rows?: Record<string, Partial<Parameters<typeof buildMonth>[1] & object>>; status?: "active" | "inactive" } = {}): PayrollDto {
  const list = monthsBetween("2025-01-01", TODAY);
  const months: PayrollMonthDto[] = list.map((month, i) => {
    const settled = month < "2026-10-01";
    const row = settled
      ? {
          timesheetSubmittedOn: dueDate(month, 5),
          employerReceivedOn: dueDate(month, 10),
          candidatePaidOn: dueDate(month, 15),
          salaryPaidMinor: 100,
          invoiceSentAt: null,
          lastFollowUpAt: null,
          nudgeCount: 0,
        }
      : null;
    const merged = overrides.rows?.[month] ? { ...(row ?? blank()), ...overrides.rows[month] } : row;
    return buildMonth(terms, merged as never, month, i + 1, TODAY, null);
  });
  return {
    id: "p1",
    status: overrides.status ?? "active",
    employerId: "e1",
    employerName: "Acme Ltd",
    employerEmail: "a@acme.test",
    candidateId: "c1",
    candidateName: "Asha Rao",
    candidateEmail: "asha@test.dev",
    currency: "INR",
    annualCtcMinor: 100_000_000,
    feeBps: 1250,
    timesheetDay: 5,
    employerTransferDay: 10,
    candidatePayoutDay: 15,
    startDate: "2025-01-01",
    deactivatedAt: null,
    deactivatedReason: null,
    createdAt: "2025-01-01",
    breakdown: monthlyBreakdown(100_000_000, 1250),
    tenure: tenureOf("2025-01-01", TODAY),
    lastSalaryPaid: null,
    months: months.reverse(),
  };
}
function blank() {
  return { timesheetSubmittedOn: null, employerReceivedOn: null, candidatePaidOn: null, salaryPaidMinor: null, invoiceSentAt: null, lastFollowUpAt: null, nudgeCount: 0 };
}

test("alertsFor over 22 months: settled history is silent, current timesheet 1 day out warns", () => {
  const p = payroll();
  assert.equal(p.months.length, 22);
  const alerts = alertsFor(p, TODAY);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]!.tone, "warning");
  assert.equal(alerts[0]!.message, "Timesheet due in 1 day for Asha Rao — submit before the 5th to avoid payout delay");
  assert.equal(alerts[0]!.dueOn, "2026-10-05");
  assert.equal(alerts[0]!.payrollId, "p1");
});

test("alertsFor says 'due today' and respects the horizon", () => {
  const p = payroll();
  assert.equal(alertsFor(p, "2026-10-05")[0]!.message, "Timesheet due today for Asha Rao — submit before the 5th to avoid payout delay");
  assert.equal(alertsFor(p, "2026-10-02").length, 1); // 3 days out
  assert.equal(alertsFor(p, "2026-10-01").length, 0); // 4 days out
  assert.equal(alertsFor(p, "2026-10-01", 5).length, 1);
});

test("alertsFor: overdue current and previous legs are danger, sorted before warnings then by due date", () => {
  const p = payroll({
    rows: {
      "2026-08-01": { candidatePaidOn: null }, // previous month, payout overdue (due 15 Aug)
      "2026-09-01": { employerReceivedOn: null }, // previous month, transfer overdue (due 10 Sep)
      "2026-10-01": { timesheetSubmittedOn: "2026-10-02", employerReceivedOn: null }, // current: transfer pending, 6 days out
    },
  });
  const alerts = alertsFor(p, "2026-10-12"); // 2 days after the 10th, payout 3 days out
  assert.deepEqual(
    alerts.map((a) => [a.tone, a.dueOn]),
    [
      ["danger", "2026-08-15"],
      ["danger", "2026-09-10"],
      ["danger", "2026-10-10"],
      ["warning", "2026-10-15"],
    ],
  );
  assert.equal(alerts[0]!.message, "Pay Asha Rao overdue — was due 15 Aug");
  assert.equal(alerts[1]!.message, "Salary transfer from Acme Ltd overdue — was due 10 Sep");
  assert.equal(alerts[3]!.message, "Pay Asha Rao due in 3 days (the 15th)");
});

test("alertsFor: overdue timesheet wording, and an inactive payroll raises nothing", () => {
  const p = payroll({ rows: { "2026-10-01": blank() } });
  const late = alertsFor(p, "2026-10-08");
  assert.equal(late[0]!.tone, "danger");
  assert.equal(late[0]!.message, "Timesheet overdue for Asha Rao — was due 5 Oct");
  assert.equal(late[1]!.message, "Salary transfer from Acme Ltd due in 2 days (the 10th)");
  assert.deepEqual(alertsFor(payroll({ status: "inactive", rows: { "2026-10-01": blank() } }), "2026-10-08"), []);
});

test("alertsFor keys are unique per payroll, month and leg", () => {
  const p = payroll({ rows: { "2026-09-01": blank(), "2026-10-01": blank() } });
  const keys = alertsFor(p, "2026-10-12").map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.length >= 6);
});
