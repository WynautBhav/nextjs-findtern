import test from "node:test";
import assert from "node:assert/strict";

import { collegePayoutStatusLabel, collegePayoutTotals, filterCollegePayouts, type CollegePayoutRow } from "./college-payouts.ts";

const row = (o: Partial<CollegePayoutRow>): CollegePayoutRow => ({
  id: "p", collegeId: "c1", collegeName: "JKLU", amountMinor: 100_000, status: "paid", referenceId: null, notes: null, paidAt: null, createdAt: new Date("2026-11-01"), ...o,
});
const rows = [
  row({ id: "1", status: "paid", amountMinor: 500_000, referenceId: "UTR123" }),
  row({ id: "2", status: "paid", amountMinor: 250_000, collegeName: "Poornima", collegeId: "c2" }),
  row({ id: "3", status: "requested", amountMinor: 120_000 }),
  row({ id: "4", status: "rejected", amountMinor: 900_000 }),
  row({ id: "5", status: "failed", amountMinor: 70_000 }),
];

test("totals: rejected and failed requests are not money paid or waiting", () => {
  const t = collegePayoutTotals(rows);
  assert.deepEqual([t.paidMinor, t.paidCount, t.pendingMinor, t.pendingCount], [750_000, 2, 120_000, 1]);
  assert.equal(t.totalMinor, t.paidMinor + t.pendingMinor);
  assert.equal(t.total, 5);
  assert.equal(t.paidCount + t.pendingCount + t.otherCount, t.total);
});

test("filter by status and by college name or reference", () => {
  assert.deepEqual(filterCollegePayouts(rows, { status: "paid" }).map((r) => r.id), ["1", "2"]);
  assert.deepEqual(filterCollegePayouts(rows, { status: "pending" }).map((r) => r.id), ["3"]);
  assert.deepEqual(filterCollegePayouts(rows, { q: "poorn" }).map((r) => r.id), ["2"]);
  assert.deepEqual(filterCollegePayouts(rows, { q: "utr123" }).map((r) => r.id), ["1"]);
  assert.equal(filterCollegePayouts(rows, {}).length, 5);
});

test("a requested withdrawal reads as Pending", () => {
  assert.equal(collegePayoutStatusLabel("requested"), "Pending");
  assert.equal(collegePayoutStatusLabel("paid"), "Paid");
});
