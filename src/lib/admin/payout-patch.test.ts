import assert from "node:assert/strict";
import { test } from "node:test";

import { markPaidAt, payoutPatchSchema, payoutTransitionProblem } from "./payout-patch.ts";

const msg = (body: unknown) => {
  const r = payoutPatchSchema.safeParse(body);
  return r.success ? null : r.error.issues[0].message;
};

test("mark paid needs a bank reference", () => {
  assert.equal(msg({ status: "paid" }), "A bank reference is required to mark a payout paid");
  assert.equal(msg({ status: "paid", referenceId: "   " }), "A bank reference is required to mark a payout paid");
  assert.equal(msg({ status: "paid", referenceId: "UTR1" }), null);
  assert.equal(msg({ status: "failed" }), null);
});

test("an empty patch is refused, and the paid time is shaped like the stipend log's", () => {
  assert.equal(msg({}), "Nothing to update");
  assert.equal(msg({ status: "paid", referenceId: "U", paidOn: "20/11/2026", paidTime: "10:00" }) !== null, true);
  assert.equal(msg({ status: "paid", referenceId: "U", paidOn: "2026-11-20", paidTime: "25:00" }) !== null, true);
  assert.equal(msg({ status: "paid", referenceId: "U", paidOn: "2026-11-20", paidTime: "10:00" }), null);
});

test("a mass-assigned amount, kind or raw is dropped, not stored", () => {
  const r = payoutPatchSchema.safeParse({ status: "paid", referenceId: "U", amountMinor: 1, kind: "stipend", raw: {}, internId: "x" });
  assert.ok(r.success);
  assert.deepEqual(Object.keys(r.data).sort(), ["referenceId", "status"]);
});

test("paid at: the moment typed, India time; now when none is typed; never in the future", () => {
  const now = new Date("2026-12-01T05:00:00Z"); // 10:30 IST
  assert.deepEqual(markPaidAt({}, now), { ok: true, paidAt: now });
  const past = markPaidAt({ paidOn: "2026-11-30", paidTime: "18:45" }, now);
  assert.ok(past.ok && past.paidAt.toISOString() === "2026-11-30T13:15:00.000Z");
  assert.deepEqual(markPaidAt({ paidOn: "2026-12-01", paidTime: "10:31" }, now), { ok: false, error: "The payment time cannot be in the future" });
  assert.deepEqual(markPaidAt({ paidOn: "2026-12-02" }, now), { ok: false, error: "The payment date cannot be in the future" });
  assert.deepEqual(markPaidAt({ paidTime: "10:00" }, now), { ok: false, error: "Pick the payment date" });
});

test("a paid payout is never marked again or reopened (409); only pending can be marked paid", () => {
  assert.deepEqual(payoutTransitionProblem("paid", "paid"), { status: 409, error: "Already paid" });
  assert.deepEqual(payoutTransitionProblem("paid", "failed"), { status: 409, error: "This payout is already paid and can't be reopened" });
  assert.deepEqual(payoutTransitionProblem("paid", "pending"), { status: 409, error: "This payout is already paid and can't be reopened" });
  assert.deepEqual(payoutTransitionProblem("failed", "paid"), { status: 409, error: "Only a pending payout can be marked paid" });
  assert.equal(payoutTransitionProblem("pending", "paid"), null);
  assert.equal(payoutTransitionProblem("pending", "failed"), null);
  assert.equal(payoutTransitionProblem("paid", undefined), null, "a note on a paid payout is fine");
});
