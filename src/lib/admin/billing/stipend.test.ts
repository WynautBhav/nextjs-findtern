import assert from "node:assert/strict";
import { test } from "node:test";

import { createSchema, isManualPayout, manualPayoutPatch, manualPayoutValues, MAX_STIPEND_MINOR, paidAtOf, paidOnProblem, payrollHireProblem, updateSchema } from "./stipend.ts";

const ok = { internId: "u1", amountMinor: 1_250_000, currency: "INR", referenceId: " UTR123 ", paidOn: "2026-11-20" };

test("a complete entry validates and is trimmed", () => {
  const r = createSchema.safeParse({ ...ok, paymentId: " pay_1 ", notes: " Nov stipend " });
  assert.ok(r.success);
  assert.equal(r.data.referenceId, "UTR123");
  assert.equal(r.data.paymentId, "pay_1");
  assert.equal(r.data.notes, "Nov stipend");
});

test("every required field is enforced, with a message a person can act on", () => {
  const msg = (body: unknown) => {
    const r = createSchema.safeParse(body);
    return r.success ? null : r.error.issues[0].message;
  };
  assert.equal(msg({ ...ok, internId: "" }), "Pick a candidate");
  assert.equal(msg({ ...ok, amountMinor: 0 }), "The amount must be more than 0");
  assert.equal(msg({ ...ok, amountMinor: -5 }), "The amount must be more than 0");
  assert.equal(msg({ ...ok, amountMinor: 12.5 }), "Enter the amount");
  assert.equal(msg({ ...ok, amountMinor: MAX_STIPEND_MINOR + 1 }), "That amount is too large");
  assert.equal(msg({ ...ok, currency: "EUR" }), "Stipends and bonuses are paid in INR");
  assert.equal(msg({ ...ok, currency: "USD" }), "Stipends and bonuses are paid in INR");
  assert.equal(msg({ ...ok, referenceId: "   " }), "Enter the bank reference");
  assert.equal(msg({ ...ok, paidOn: "20/11/2026" }), "Pick the payment date");
  assert.equal(msg({ ...ok, paidOn: "2026-13-45" }), "Pick a real date");
  assert.equal(msg({ ...ok, notes: "x".repeat(501) }) !== null, true);
});

test("mass assignment: fields the form does not own (status, raw, bonusProposalId, paidAt) are not part of the entry", () => {
  const r = createSchema.safeParse({ ...ok, status: "pending", raw: { x: 1 }, bonusProposalId: "p9", paidAt: "2020-01-01T00:00:00Z", kind: "refund" });
  assert.equal(r.success, false, "a kind outside Stipend / Completion bonus is refused");
  const r2 = createSchema.safeParse({ ...ok, status: "pending", raw: { x: 1 }, bonusProposalId: "p9", paidAt: "2020-01-01T00:00:00Z" });
  assert.ok(r2.success);
  assert.deepEqual(Object.keys(r2.data).sort(), ["amountMinor", "currency", "internId", "paidOn", "referenceId"]);
});

test("a time is optional, HH:mm, India time", () => {
  assert.ok(createSchema.safeParse({ ...ok, paidTime: "09:05" }).success);
  assert.equal(createSchema.safeParse({ ...ok, paidTime: "24:00" }).success, false);
  assert.equal(createSchema.safeParse({ ...ok, paidTime: "9:5" }).success, false);
  assert.equal(paidAtOf("2026-11-20", "18:45").toISOString(), "2026-11-20T13:15:00.000Z");
  assert.equal(paidAtOf("2026-11-20").toISOString(), "2026-11-20T06:30:00.000Z");
});

test("the date and time together cannot be in the future (India time)", () => {
  const now = new Date("2026-12-01T05:00:00Z"); // 1 Dec 10:30 IST
  assert.equal(paidOnProblem("2026-12-01", now, "10:30"), null);
  assert.equal(paidOnProblem("2026-12-01", now, "10:31"), "The payment time cannot be in the future");
  assert.equal(paidOnProblem("2026-11-30", now, "23:59"), null);
  assert.equal(paidOnProblem("2026-12-02", now, "00:00"), "The payment time cannot be in the future");
});

test("a completion bonus needs the internship it is for; a stipend does not; neither can be paid in USD", () => {
  const msg = (body: unknown) => {
    const r = createSchema.safeParse(body);
    return r.success ? null : r.error.issues[0].message;
  };
  assert.equal(msg({ ...ok, kind: "completion_bonus" }), "Pick the internship this bonus is for");
  assert.equal(msg({ ...ok, kind: "completion_bonus", proposalId: "p1", currency: "USD" }), "Stipends and bonuses are paid in INR");
  assert.equal(msg({ ...ok, kind: "completion_bonus", proposalId: "p1" }), null);
  assert.equal(msg({ ...ok, kind: "stipend" }), null);
});

test("a logged completion bonus is a paid bonus row tied to its internship, a stipend one is not", () => {
  const b = manualPayoutValues(createSchema.parse({ ...ok, amountMinor: 200000, kind: "completion_bonus", proposalId: "p1", paidTime: "16:20" }), "admin1", new Date("2026-11-30T10:00:00Z"));
  assert.equal(b.kind, "completion_bonus");
  assert.equal(b.bonusProposalId, "p1");
  assert.equal(b.status, "paid");
  assert.equal(b.paidAt.toISOString(), "2026-11-20T10:50:00.000Z");
  assert.equal("proposalId" in (b.raw as object), false, "stipend code must never link this row to a placement");
  const s = manualPayoutValues(createSchema.parse({ ...ok, proposalId: "p1" }), "admin1");
  assert.equal(s.kind, "stipend");
  assert.equal(s.bonusProposalId, null);
});

test("an edit can move the time of day; a date-only edit keeps the time", () => {
  const existing = { amountMinor: 1_250_000, currency: "INR", referenceId: "UTR123", paidAt: paidAtOf("2026-11-20", "18:45"), raw: { source: "manual_log" } };
  assert.deepEqual(manualPayoutPatch(existing, updateSchema.parse({ paidOn: "2026-11-20" })), { set: {}, changed: {} });
  const t = manualPayoutPatch(existing, updateSchema.parse({ paidTime: "09:00" }));
  assert.equal((t.set.paidAt as Date).toISOString(), "2026-11-20T03:30:00.000Z");
  const d = manualPayoutPatch(existing, updateSchema.parse({ paidOn: "2026-11-19" }));
  assert.equal((d.set.paidAt as Date).toISOString(), "2026-11-19T13:15:00.000Z");
});

test("the payment date cannot be in the future (India day)", () => {
  const now = new Date("2026-11-30T20:00:00Z"); // 1 Dec 01:30 IST
  assert.equal(paidOnProblem("2026-12-01", now), null);
  assert.equal(paidOnProblem("2026-12-02", now), "The payment date cannot be in the future");
  assert.equal(paidOnProblem("2026-11-30", now), null);
});

test("the stored row is a paid stipend marked manual, dated at noon India time", () => {
  const v = manualPayoutValues(createSchema.parse({ ...ok, paymentId: "pay_1", notes: "n" }), "admin1", new Date("2026-11-30T10:00:00Z"));
  assert.equal(v.status, "paid");
  assert.equal(v.kind, "stipend");
  assert.equal(v.currency, "INR");
  assert.equal(v.paidAt.toISOString(), "2026-11-20T06:30:00.000Z");
  assert.deepEqual(v.raw, { source: "manual_log", paymentId: "pay_1", opsNote: "n", loggedBy: "admin1", loggedAt: "2026-11-30T10:00:00.000Z" });
  assert.equal(isManualPayout(v.raw), true);
  assert.equal(isManualPayout({ source: "employer_due" }), false);
  assert.equal(isManualPayout(null), false);
  assert.equal(paidAtOf("2026-11-20").toISOString(), v.paidAt.toISOString());
});

test("an edit needs at least one field, and the patch reports only what changed", () => {
  assert.equal(updateSchema.safeParse({}).success, false);
  const existing = { amountMinor: 1_250_000, currency: "INR", referenceId: "UTR123", paidAt: paidAtOf("2026-11-20"), raw: { source: "manual_log", paymentId: "pay_1", opsNote: "n" } };
  const same = manualPayoutPatch(existing, updateSchema.parse({ amountMinor: 1_250_000, referenceId: "UTR123", paidOn: "2026-11-20" }));
  assert.deepEqual(same, { set: {}, changed: {} });
  assert.equal(updateSchema.safeParse({ currency: "USD" }).success, false, "an edit cannot move a payout to USD");
  const p = manualPayoutPatch({ ...existing, currency: "USD" }, updateSchema.parse({ amountMinor: 1_300_000, currency: "INR", paymentId: "", notes: "new" }));
  assert.equal(p.set.amountMinor, 1_300_000);
  assert.equal(p.set.currency, "INR"); // an old dollar row is moved to rupees by the edit
  assert.deepEqual(p.set.raw, { source: "manual_log", opsNote: "new" });
  assert.deepEqual(Object.keys(p.changed).sort(), ["amountMinor", "currency", "notes", "paymentId"]);
  assert.deepEqual(p.changed.amountMinor, { from: 1_250_000, to: 1_300_000 });
});

test("a payroll salary payment needs the hire it is for, is a paid INR row, and links the hire the way stipend rows do (raw.proposalId)", () => {
  assert.equal(createSchema.safeParse({ ...ok, kind: "payroll" }).success, false);
  const r = createSchema.safeParse({ ...ok, kind: "payroll" });
  assert.ok(!r.success && r.error.issues[0].message === "Pick the full-time hire this salary is for");
  assert.equal(createSchema.safeParse({ ...ok, kind: "payroll", proposalId: "p1", currency: "USD" }).success, false);
  const v = manualPayoutValues(createSchema.parse({ ...ok, kind: "payroll", proposalId: "p1" }), "admin1", new Date("2026-11-30T10:00:00Z"));
  assert.equal(v.kind, "payroll");
  assert.equal(v.status, "paid");
  assert.equal(v.bonusProposalId, null, "not a completion bonus");
  assert.equal((v.raw as { proposalId?: string }).proposalId, "p1");
  assert.equal(isManualPayout(v.raw), true);
});

test("a payroll payment is refused unless the proposal is a hired USD full-time offer", () => {
  const payrollOffer = { fullTimeOffer: { annualSalaryMinor: 6_000_000 } };
  const hired = { status: "hired", hiredAt: null, offerDetails: payrollOffer, currency: "USD" };
  assert.equal(payrollHireProblem(hired), null);
  assert.equal(payrollHireProblem({ ...hired, status: "completed" }), null);
  assert.match(payrollHireProblem({ ...hired, status: "accepted" }) ?? "", /not hired/);
  assert.match(payrollHireProblem({ ...hired, currency: "INR" }) ?? "", /payroll/);
  assert.match(payrollHireProblem({ ...hired, offerDetails: {} }) ?? "", /payroll/);
});
