import assert from "node:assert/strict";
import { test } from "node:test";

import { createSchema, isManualPayout, manualPayoutPatch, manualPayoutValues, MAX_STIPEND_MINOR, paidAtOf, paidOnProblem, updateSchema } from "./stipend.ts";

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
  assert.equal(msg({ ...ok, currency: "EUR" }), "Pick INR or USD");
  assert.equal(msg({ ...ok, referenceId: "   " }), "Enter the bank reference");
  assert.equal(msg({ ...ok, paidOn: "20/11/2026" }), "Pick the payment date");
  assert.equal(msg({ ...ok, paidOn: "2026-13-45" }), "Pick a real date");
  assert.equal(msg({ ...ok, notes: "x".repeat(501) }) !== null, true);
});

test("mass assignment: fields the form does not own (status, kind, raw) are not part of the entry", () => {
  const r = createSchema.safeParse({ ...ok, status: "pending", kind: "completion_bonus", raw: { x: 1 } });
  assert.ok(r.success);
  assert.deepEqual(Object.keys(r.data).sort(), ["amountMinor", "currency", "internId", "paidOn", "referenceId"]);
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
  const p = manualPayoutPatch(existing, updateSchema.parse({ amountMinor: 1_300_000, currency: "USD", paymentId: "", notes: "new" }));
  assert.equal(p.set.amountMinor, 1_300_000);
  assert.equal(p.set.currency, "USD");
  assert.deepEqual(p.set.raw, { source: "manual_log", opsNote: "new" });
  assert.deepEqual(Object.keys(p.changed).sort(), ["amountMinor", "currency", "notes", "paymentId"]);
  assert.deepEqual(p.changed.amountMinor, { from: 1_250_000, to: 1_300_000 });
});
