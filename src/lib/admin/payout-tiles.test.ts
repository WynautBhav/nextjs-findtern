import test from "node:test";
import assert from "node:assert/strict";

import { ledgerTiles } from "./payout-tiles.ts";

const m = (inr: number, usd = 0) => ({ inr, usd });

test("Total is paid plus pending per currency, bonuses included in paid", () => {
  const t = ledgerTiles({ paid: m(700_000, 4_000), bonusPaid: m(50_000), pending: m(250_000, 1_000), paidCount: 7, pendingCount: 3, failedCount: 2, total: 14 });
  assert.deepEqual(t.paid, m(750_000, 4_000));
  assert.deepEqual(t.pending, m(250_000, 1_000));
  assert.deepEqual(t.total, m(1_000_000, 5_000));
});

test("a dollar payout is never added into the rupee total", () => {
  const t = ledgerTiles({ paid: m(0, 10_000), bonusPaid: m(0), pending: m(0, 5_000), paidCount: 1, pendingCount: 1, failedCount: 0, total: 2 });
  assert.deepEqual(t.total, m(0, 15_000));
});

test("paid, pending and failed counts never exceed the record count", () => {
  const t = ledgerTiles({ paid: m(0), bonusPaid: m(0), pending: m(0), paidCount: 7, pendingCount: 3, failedCount: 2, total: 14 });
  assert.equal(t.paidCount + t.pendingCount + t.failedCount <= t.totalCount, true);
  assert.equal(t.otherCount, 2);
  assert.equal(t.paidCount + t.pendingCount + t.failedCount + t.otherCount, t.totalCount);
});
