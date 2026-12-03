import assert from "node:assert/strict";
import test from "node:test";

import { logDecision, refundRow, type RefundFacts } from "./intern-refunds.ts";

const base: RefundFacts = {
  internId: "i1", name: "Romil", email: "r@x.example", phone: null, promo: null, college: false,
  paidMinor: 149_900, payment: { rowId: "p1", amountMinor: 149_900, currency: "INR" },
  startsAt: "2026-11-27T10:00:00Z", misses: 0, received: 0, hiddenDays: 0, hiddenOver: false, ended: false, endedWhy: null,
  hired: false, refunded: null, inFlight: false,
};

test("refund date is the guarantee start + 6 months, India day; month ends clamp", () => {
  assert.equal(refundRow(base).refundDate, "2027-05-27");
  assert.equal(refundRow({ ...base, startsAt: "2026-08-31T08:00:00Z" }).refundDate, "2027-02-28");
  // 21:00 UTC is already the next day in India.
  assert.equal(refundRow({ ...base, startsAt: "2026-07-20T21:00:00Z" }).refundDate, "2027-01-21");
  assert.equal(refundRow({ ...base, startsAt: null }).refundDate, null);
});

test("status: refunded wins, then college, no fee, placed, ended; otherwise eligible", () => {
  assert.equal(refundRow(base).status, "eligible");
  assert.equal(refundRow(base).canLog, true);
  assert.equal(refundRow({ ...base, refunded: { amountMinor: 1, reference: "UTR1", at: null }, college: true }).status, "refunded");
  assert.deepEqual([refundRow({ ...base, college: true, paidMinor: 0 }).status, refundRow({ ...base, college: true, paidMinor: 0 }).reason], ["not_eligible", "College account"]);
  assert.equal(refundRow({ ...base, paidMinor: 0 }).reason, "No fee paid");
  assert.equal(refundRow({ ...base, hired: true }).reason, "Placed with an employer");
  assert.equal(refundRow({ ...base, ended: true, endedWhy: "3 offers missed (3 turned down)" }).reason, "3 offers missed (3 turned down)");
  for (const r of [refundRow({ ...base, college: true }), refundRow({ ...base, ended: true })]) assert.equal(r.canLog, false);
});

test("an eligible row with no payment row or a gateway refund under way cannot be logged, and says why", () => {
  const none = refundRow({ ...base, payment: null });
  assert.deepEqual([none.status, none.canLog, none.blocked], ["eligible", false, "No fee payment on record"]);
  const busy = refundRow({ ...base, inFlight: true });
  assert.deepEqual([busy.canLog, busy.blocked], [false, "Refund already in progress"]);
});

test("log decision: amount 1..paid, a real reference, only on an eligible row", () => {
  const row = refundRow(base);
  assert.deepEqual(logDecision(row, 149_900, "  UTR 4471-22 "), { ok: true, amountMinor: 149_900, reference: "UTR 4471-22" });
  assert.equal(logDecision(row, 50_000, "pay_ABC123").ok, true); // a partial refund
  for (const amt of [0, -1, 1.5, "149900", 149_901]) assert.equal(logDecision(row, amt, "UTR12345").ok, false, String(amt));
  for (const ref of ["", "  ", "ab", "<script>", "x".repeat(81), 42]) assert.equal(logDecision(row, 100, ref).ok, false, String(ref));
  assert.equal(logDecision(refundRow({ ...base, college: true }), 100, "UTR12345").ok, false);
  assert.equal(logDecision(refundRow({ ...base, refunded: { amountMinor: 100, reference: "A1", at: null } }), 100, "UTR12345").ok, false);
  assert.equal(logDecision(undefined, 100, "UTR12345").ok, false);
});
