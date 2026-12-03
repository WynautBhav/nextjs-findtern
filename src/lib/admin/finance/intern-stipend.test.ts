import { test } from "node:test";
import assert from "node:assert/strict";

import { breakdownOf, hoursIn, liabilityOf, monthWindow, purposeOf, stipendCalc } from "./intern-stipend.ts";

const L = (m: { paidMinor: number; deductionsMinor: number }) => liabilityOf({ months: 3, monthlyMinor: 1_500_000, ...m });

test("the owner's worked example: Latte ₹15,000 × 3, Month 2 short by ₹938", () => {
  assert.deepEqual([L({ paidMinor: 0, deductionsMinor: 0 }).adjustedMinor, L({ paidMinor: 0, deductionsMinor: 0 }).remainingMinor], [4_500_000, 4_500_000]);
  const m1 = L({ paidMinor: 1_500_000, deductionsMinor: 0 });
  assert.deepEqual([m1.months, m1.adjustedMinor, m1.remainingMinor], [3, 4_500_000, 3_000_000]);
  const calc = stipendCalc({ monthlyMinor: 1_500_000, workedHours: 150, absentHours: 10, paidLeaveDays: 0 });
  assert.equal(calc.hourlyMinor, 9375); // ₹93.75/hr
  assert.equal(calc.deductionMinor, 93_800); // ₹937.50 → ₹938
  assert.equal(calc.netMinor, 1_406_200); // ₹14,062
  const m2 = L({ paidMinor: 1_500_000 + calc.netMinor, deductionsMinor: calc.deductionMinor });
  assert.deepEqual([m2.adjustedMinor, m2.remainingMinor], [4_406_200, 1_500_000]);
  const m3 = L({ paidMinor: 1_500_000 + calc.netMinor + 1_500_000, deductionsMinor: calc.deductionMinor });
  assert.deepEqual([m3.adjustedMinor, m3.remainingMinor], [4_406_200, 0]);
});

test("paid leave covers absence first; 16 unpaid hours cost ₹1,500", () => {
  assert.equal(stipendCalc({ monthlyMinor: 1_500_000, workedHours: 0, absentHours: 16, paidLeaveDays: 2 }).deductionMinor, 0);
  assert.equal(stipendCalc({ monthlyMinor: 1_500_000, workedHours: 0, absentHours: 24, paidLeaveDays: 1 }).unpaidHours, 16);
  assert.equal(stipendCalc({ monthlyMinor: 1_500_000, workedHours: 0, absentHours: 16, paidLeaveDays: 0 }).deductionMinor, 150_000);
});

test("a deduction never goes past the month's stipend, and the liability never below zero", () => {
  const c = stipendCalc({ monthlyMinor: 800_000, workedHours: 0, absentHours: 400, paidLeaveDays: 0 });
  assert.equal(c.netMinor, 0);
  assert.equal(liabilityOf({ months: 1, monthlyMinor: 800_000, paidMinor: 900_000, deductionsMinor: 0 }).remainingMinor, 0);
});

test("purpose names the month; the last of several is the final one", () => {
  assert.equal(purposeOf(1, 3), "Month 1 stipend");
  assert.equal(purposeOf(3, 3), "Final month stipend (Month 3)");
  assert.equal(purposeOf(1, 1), "Month 1 stipend");
});

test("month windows and the hours inside one", () => {
  assert.deepEqual(monthWindow("2026-09-15", 3, 2), { start: "2026-10-15", end: "2026-11-14" });
  assert.equal(monthWindow("2026-09-15", 3, 4), null);
  const w = { start: "2026-10-15", end: "2026-11-14" };
  const h = hoursIn(
    [
      { date: "2026-10-14", status: "Absent", hours: 0 },
      { date: "2026-10-15", status: "Present", hours: 8 },
      { date: "2026-10-16", status: "Absent", hours: 0 },
      { date: "2026-10-17", status: "Leave", hours: 0 },
      { date: "2026-10-16", status: "Absent", hours: 0 },
    ],
    w,
  );
  assert.deepEqual(h, { workedHours: 8, absentHours: 16, days: 3 });
});

test("breakdownOf reads what a payout stored, and nothing from a payout without it", () => {
  assert.equal(breakdownOf({}), null);
  assert.equal(breakdownOf({ stipend: { month: 2, deductionMinor: 93_800 } })?.deductionMinor, 93_800);
  assert.equal(breakdownOf({ stipend: { deductionMinor: -5 } })?.deductionMinor, 0);
});

test("Log a payment spreads the stipend over the hours the employer booked, not a flat 160", async () => {
  const { stipendHoursOf } = await import("./intern-stipend.ts");
  // The offer's own monthly hours: 22 days less paid leave, at 8 hours (offer.ts scheduledMonthlyHours).
  assert.equal(stipendHoursOf({ monthlyHours: 176, weeklySchedule: "mon_fri", paidLeavesPerMonth: 0 }), 176);
  assert.equal(stipendHoursOf({ monthlyHours: 120, weeklySchedule: "mon_fri", paidLeavesPerMonth: 0 }), 120);
  // An older offer that stored no hours: the schedule says, not 160.
  assert.equal(stipendHoursOf({ monthlyHours: 0, weeklySchedule: "mon_sat", paidLeavesPerMonth: 1 }), 200);
  // ₹12,000 over 120 booked hours is ₹100/hr, so one unpaid day costs ₹800 (it was ₹600 at ÷160).
  const c = stipendCalc({ monthlyMinor: 1_200_000, workedHours: 112, absentHours: 8, paidLeaveDays: 0, hoursPerMonth: stipendHoursOf({ monthlyHours: 120, weeklySchedule: "mon_fri", paidLeavesPerMonth: 0 }) });
  assert.deepEqual([c.hourlyMinor, c.deductionMinor, c.netMinor], [10_000, 80_000, 1_120_000]);
});
