import assert from "node:assert/strict";
import { test } from "node:test";

import { checkActualDate, checkMonthWindow, isMonthParam, monthInputSchema } from "./month-input.ts";

const TODAY = "2026-12-04";

test("month param: first-of-month only, real dates", () => {
  assert.equal(isMonthParam("2027-02-01"), true);
  assert.equal(isMonthParam("2026-12-01"), true);
  assert.equal(isMonthParam("2026-12-15"), false);
  assert.equal(isMonthParam("2026-13-01"), false);
  assert.equal(isMonthParam("2026-1-01"), false);
  assert.equal(isMonthParam("../2026-12-01"), false);
});

test("future month refused, current month allowed", () => {
  assert.ok(checkMonthWindow("2026-01-01", "2027-02-01", TODAY));
  assert.ok(checkMonthWindow("2026-01-01", "2027-01-01", TODAY));
  assert.equal(checkMonthWindow("2026-01-01", "2026-12-01", TODAY), null);
});

test("month before the start month refused, start month allowed", () => {
  assert.ok(checkMonthWindow("2026-06-15", "2026-05-01", TODAY));
  assert.equal(checkMonthWindow("2026-06-15", "2026-06-01", TODAY), null);
});

test("actual dates: no future, not far before the month", () => {
  assert.ok(checkActualDate("2026-12-01", "2026-12-05", TODAY));
  assert.equal(checkActualDate("2026-12-01", "2026-12-04", TODAY), null);
  assert.equal(checkActualDate("2026-12-01", "2026-11-01", TODAY), null);
  assert.ok(checkActualDate("2026-12-01", "2026-10-30", TODAY));
});

test("body: valid, null clears, empty and unknown keys refused", () => {
  const ok = monthInputSchema.safeParse({ candidatePaidOn: "2027-02-05", salaryPaidMinor: 100000 });
  assert.equal(ok.success, true);
  const clear = monthInputSchema.safeParse({ employerReceivedOn: null, salaryPaidMinor: null });
  assert.equal(clear.success, true);
  if (clear.success) assert.equal(clear.data.employerReceivedOn, null);
  assert.equal(monthInputSchema.safeParse({}).success, false);
  assert.equal(monthInputSchema.safeParse({ invoicePaymentId: "x", candidatePaidOn: "2026-12-01" }).success, false);
  assert.equal(monthInputSchema.safeParse({ payrollId: "x" }).success, false);
  assert.equal(monthInputSchema.safeParse({ candidatePaidOn: "2026-02-30" }).success, false);
  assert.equal(monthInputSchema.safeParse({ salaryPaidMinor: -1 }).success, false);
  assert.equal(monthInputSchema.safeParse({ salaryPaidMinor: 1.5 }).success, false);
  assert.equal(monthInputSchema.safeParse({ salaryPaidMinor: 10 ** 12 + 1 }).success, false);
});
