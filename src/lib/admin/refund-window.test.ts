import assert from "node:assert/strict";
import { test } from "node:test";

import { refundedWithin } from "./refund-window.ts";

const order = (over: Record<string, unknown>) => ({ status: "paid", amountMinor: 100_000, currency: "INR", paidAt: "2026-11-01T05:00:00Z", raw: {}, ...over }) as never;
const refund = (id: string, amountMinor: number, at: string | null) => ({ id, amountMinor, status: "processed", at });
const NOV = { since: new Date("2026-11-10T18:30:00Z"), until: new Date("2026-11-17T18:30:00Z") };

test("a refund counts in the window of the day it was made, not the day the order was paid", () => {
  const o = order({ raw: { refunds: [refund("r1", 25_000, "2026-11-15T10:00:00Z")] } });
  assert.deepEqual(refundedWithin([o], NOV), { inr: 25_000, usd: 0 });
  assert.deepEqual(refundedWithin([o], { since: new Date("2026-11-16T00:00:00Z"), until: null }), { inr: 0, usd: 0 });
  assert.deepEqual(refundedWithin([o], {}), { inr: 25_000, usd: 0 });
});

test("window bounds are [since, until): a refund exactly at until is the next window's", () => {
  const o = order({ raw: { refunds: [refund("r1", 100, "2026-11-17T18:30:00Z")] } });
  assert.deepEqual(refundedWithin([o], NOV), { inr: 0, usd: 0 });
  assert.deepEqual(refundedWithin([o], { since: NOV.until }), { inr: 100, usd: 0 });
});

test("USD refunds stay in dollars next to the rupee ones, never converted", () => {
  const usd = order({ currency: "USD", amountMinor: 35_000, raw: { refunds: [refund("r1", 10_000, "2026-11-15T10:00:00Z")] } });
  const inr = order({ raw: { refunds: [refund("r2", 5_000, "2026-11-15T10:00:00Z")] } });
  assert.deepEqual(refundedWithin([usd, inr], NOV), { inr: 5_000, usd: 10_000 });
});

test("refunds beyond what was paid are capped at paid; unprocessed ones are not money back", () => {
  const o = order({ amountMinor: 10_000, raw: { refunds: [refund("r1", 8_000, "2026-11-12T00:00:00Z"), refund("r2", 8_000, "2026-11-13T00:00:00Z"), { id: "r3", amountMinor: 500, status: "pending", at: "2026-11-13T00:00:00Z" }] } });
  assert.deepEqual(refundedWithin([o], {}), { inr: 10_000, usd: 0 });
});

test("a refund with no date falls back to the order's paid date; a label-only refund counts fully at paid date", () => {
  const dated = order({ paidAt: "2026-11-12T05:00:00Z", raw: { refunds: [refund("r1", 700, null)] } });
  assert.deepEqual(refundedWithin([dated], NOV), { inr: 700, usd: 0 });
  const label = order({ status: "refunded", amountMinor: 4_000, paidAt: "2026-11-12T05:00:00Z" });
  assert.deepEqual(refundedWithin([label], NOV), { inr: 4_000, usd: 0 });
});

test("orders that were never paid contribute nothing", () => {
  assert.deepEqual(refundedWithin([order({ status: "created", raw: { refunds: [refund("r1", 500, "2026-11-12T00:00:00Z")] } })], {}), { inr: 0, usd: 0 });
});
