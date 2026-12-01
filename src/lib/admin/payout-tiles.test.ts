import test from "node:test";
import assert from "node:assert/strict";

import { ledgerTiles } from "./payout-tiles.ts";

test("Total INR is paid plus pending, bonuses included in paid", () => {
  const t = ledgerTiles({ paidMinor: 700_000, bonusPaidMinor: 50_000, pendingMinor: 250_000, paidCount: 7, pendingCount: 3, failedCount: 2, total: 14 });
  assert.equal(t.paidMinor, 750_000);
  assert.equal(t.pendingMinor, 250_000);
  assert.equal(t.totalMinor, t.paidMinor + t.pendingMinor);
  assert.equal(t.totalMinor, 1_000_000);
});

test("paid, pending and failed counts never exceed the record count", () => {
  const t = ledgerTiles({ paidMinor: 0, bonusPaidMinor: 0, pendingMinor: 0, paidCount: 7, pendingCount: 3, failedCount: 2, total: 14 });
  assert.equal(t.paidCount + t.pendingCount + t.failedCount <= t.total, true);
  assert.equal(t.otherCount, 2);
  assert.equal(t.paidCount + t.pendingCount + t.failedCount + t.otherCount, t.total);
});
