import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateEmailSchema, createPayrollSchema, escapeLike, firstOfMonthIst, patchPayrollSchema } from "./validate.ts";

const ok = {
  employerId: "e1", candidateId: "c1", currency: "INR", annualCtcMinor: 120_000_000, feeBps: 1250,
  timesheetDay: 25, employerTransferDay: 1, candidatePayoutDay: 5, startDate: "2026-12-01",
};

test("create accepts 12.5 % = 1250 and a valid body", () => {
  const r = createPayrollSchema.safeParse(ok);
  assert.ok(r.success);
  assert.equal(r.data.feeBps, 1250);
});
test("create: startDate optional, but must be a real day", () => {
  const rest: Partial<typeof ok> = { ...ok };
  delete rest.startDate;
  assert.ok(createPayrollSchema.safeParse(rest).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, startDate: "2026-02-30" }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, startDate: "12/01/2026" }).success);
});
test("create rejects day 0 and 32", () => {
  for (const k of ["timesheetDay", "employerTransferDay", "candidatePayoutDay"]) {
    assert.ok(!createPayrollSchema.safeParse({ ...ok, [k]: 0 }).success);
    assert.ok(!createPayrollSchema.safeParse({ ...ok, [k]: 32 }).success);
  }
});
test("create rejects fee over 100 %, negative fee, zero/negative/huge/fractional CTC, bad currency", () => {
  assert.ok(!createPayrollSchema.safeParse({ ...ok, feeBps: 10_001 }).success);
  assert.ok(createPayrollSchema.safeParse({ ...ok, feeBps: 10_000 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, feeBps: -1 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, annualCtcMinor: -5 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, annualCtcMinor: 0 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, annualCtcMinor: 12_000_000_001 }).success);
  assert.ok(createPayrollSchema.safeParse({ ...ok, annualCtcMinor: 12_000_000_000, feeBps: 10_000 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, annualCtcMinor: 10.5 }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, currency: "EUR" }).success);
});
test("create rejects unknown keys (mass assignment)", () => {
  assert.ok(!createPayrollSchema.safeParse({ ...ok, status: "inactive" }).success);
  assert.ok(!createPayrollSchema.safeParse({ ...ok, createdBy: "x" }).success);
});
test("patch: terms subset ok, unknown keys and ids rejected, empty rejected", () => {
  assert.ok(patchPayrollSchema.safeParse({ feeBps: 1250 }).success);
  assert.ok(!patchPayrollSchema.safeParse({}).success);
  assert.ok(!patchPayrollSchema.safeParse({ feeBps: 1250, role: "admin" }).success);
  assert.ok(!patchPayrollSchema.safeParse({ employerId: "other" }).success);
  assert.ok(!patchPayrollSchema.safeParse({ candidateId: "other" }).success);
  assert.ok(!patchPayrollSchema.safeParse({ feeBps: 20_000 }).success);
  assert.ok(!patchPayrollSchema.safeParse({ timesheetDay: 32 }).success);
});
test("patch: deactivate needs a 3-300 char reason; reactivate takes nothing else", () => {
  assert.ok(!patchPayrollSchema.safeParse({ status: "inactive" }).success);
  assert.ok(!patchPayrollSchema.safeParse({ status: "inactive", reason: "  ab " }).success);
  assert.ok(!patchPayrollSchema.safeParse({ status: "inactive", reason: "x".repeat(301) }).success);
  assert.ok(patchPayrollSchema.safeParse({ status: "inactive", reason: "Contract ended" }).success);
  assert.ok(patchPayrollSchema.safeParse({ status: "active" }).success);
  assert.ok(!patchPayrollSchema.safeParse({ status: "active", feeBps: 1 }).success);
  assert.ok(!patchPayrollSchema.safeParse({ status: "deleted" }).success);
});
test("helpers", () => {
  assert.equal(firstOfMonthIst(new Date("2026-12-31T20:00:00Z")), "2027-01-01"); // already 1 Jan in IST
  assert.equal(firstOfMonthIst(new Date("2026-12-04T10:00:00Z")), "2026-12-01");
  assert.equal(escapeLike("a%b_c\\"), "a\\%b\\_c\\\\");
  assert.equal(candidateEmailSchema.parse(" A@B.com "), "a@b.com");
});
