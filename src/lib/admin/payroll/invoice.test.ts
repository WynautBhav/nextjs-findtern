import assert from "node:assert/strict";
import { test } from "node:test";

import { daysOverdue, feeLabel, invoiceLines, monthLabel, monthPeriod, NUDGE_GAP_MS, nudgeWaitMinutes } from "./invoice.ts";
import { monthlyBreakdown } from "./schedule.ts";

test("monthLabel and monthPeriod name the month and its real last day", () => {
  assert.equal(monthLabel("2026-12-01"), "Dec 2026");
  assert.deepEqual(monthPeriod("2026-12-01"), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(monthPeriod("2027-02-01"), { start: "2027-02-01", end: "2027-02-28" });
  assert.deepEqual(monthPeriod("2028-02-01"), { start: "2028-02-01", end: "2028-02-29" });
  assert.deepEqual(monthPeriod("2026-11-01"), { start: "2026-11-01", end: "2026-11-30" });
});

test("feeLabel drops needless zeros", () => {
  assert.equal(feeLabel(1250), "12.5%");
  assert.equal(feeLabel(1000), "10%");
  assert.equal(feeLabel(1275), "12.75%");
});

test("invoiceLines: salary + fee, adding up to the monthly total", () => {
  const b = monthlyBreakdown(120_000_000, 1250); // 12,00,000.00 a year, 12.5 %
  const lines = invoiceLines(b, 1250, "2026-12-01");
  assert.deepEqual(lines.map((l) => l.label), ["Salary for Dec 2026", "Consulting fee 12.5%"]);
  assert.equal(lines[0].amountMinor, 10_000_000);
  assert.equal(lines[1].amountMinor, 1_250_000);
  assert.equal(lines.reduce((s, l) => s + l.amountMinor, 0), b.totalMinor);
});

test("invoiceLines leaves out a zero fee and keeps rounding in the total", () => {
  const free = invoiceLines(monthlyBreakdown(100_000_001, 0), 0, "2026-01-01");
  assert.equal(free.length, 1);
  const odd = monthlyBreakdown(100_000_001, 333);
  const lines = invoiceLines(odd, 333, "2026-01-01");
  assert.equal(lines.reduce((s, l) => s + l.amountMinor, 0), odd.totalMinor);
});

test("nudgeWaitMinutes: none before any follow-up, blocked for 10 minutes, then free", () => {
  const t0 = new Date("2026-12-04T10:00:00Z");
  assert.equal(nudgeWaitMinutes(null, t0), 0);
  assert.equal(nudgeWaitMinutes(t0, t0), 10);
  assert.equal(nudgeWaitMinutes(t0, new Date(t0.getTime() + 60_000)), 9);
  assert.equal(nudgeWaitMinutes(t0, new Date(t0.getTime() + NUDGE_GAP_MS - 1)), 1);
  assert.equal(nudgeWaitMinutes(t0, new Date(t0.getTime() + NUDGE_GAP_MS)), 0);
});

test("daysOverdue counts whole days past the due day, never negative", () => {
  assert.equal(daysOverdue("2026-12-05", "2026-12-05"), 0);
  assert.equal(daysOverdue("2026-12-05", "2026-12-01"), 0);
  assert.equal(daysOverdue("2026-12-05", "2026-12-12"), 7);
  assert.equal(daysOverdue("2026-12-28", "2027-01-02"), 5);
});
