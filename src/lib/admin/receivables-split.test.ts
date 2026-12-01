import assert from "node:assert/strict";
import { test } from "node:test";

import { moneyTotalsSplit, receivedBySourceSplit, refundTotalsSplit } from "./receivables-split.ts";

type R = { id: string; status: string; source: string; amountMinor: number; currency: string };
const r = (id: string, status: string, source: string, amountMinor: number, currency = "INR"): R => ({ id, status, source, amountMinor, currency });

const RECEIVABLES: R[] = [
  r("a", "received", "company", 500_000),
  r("b", "received", "company", 12_000, "USD"),
  r("c", "received", "candidate", 249_900),
  r("d", "received", "college", 800_000),
  r("e", "due", "company", 300_000),
  r("f", "upcoming", "company", 5_000, "USD"),
  r("g", "unpaid", "candidate", 249_900),
];
const PAYABLES: R[] = [r("p1", "paid", "candidate", 100_000), r("p2", "paid", "candidate", 4_000, "USD"), r("p3", "pending", "candidate", 70_000), r("p4", "upcoming", "candidate", 3_000, "USD")];

test("moneyTotalsSplit keeps rupees and dollars apart in every figure", () => {
  const t = moneyTotalsSplit(RECEIVABLES as never, PAYABLES as never);
  assert.deepEqual(t.received, { inr: 500_000 + 249_900 + 800_000, usd: 12_000 });
  assert.deepEqual(t.due, { inr: 300_000, usd: 5_000 });
  assert.deepEqual(t.prospect, { inr: 249_900, usd: 0 });
  assert.deepEqual(t.paidOut, { inr: 100_000, usd: 4_000 });
  assert.deepEqual(t.owed, { inr: 70_000, usd: 3_000 });
  assert.deepEqual(Object.keys(t.received).sort(), ["inr", "usd"]);
});

test("received by source adds up to received, per currency (not 1-of-1)", () => {
  const by = receivedBySourceSplit(RECEIVABLES as never);
  const t = moneyTotalsSplit(RECEIVABLES as never, []);
  assert.deepEqual(by, { employer: { inr: 500_000, usd: 12_000 }, intern: { inr: 249_900, usd: 0 }, college: { inr: 800_000, usd: 0 } });
  assert.equal(by.employer.inr + by.intern.inr + by.college.inr, t.received.inr);
  assert.equal(by.employer.usd + by.intern.usd + by.college.usd, t.received.usd);
});

test("refund totals: refunded and net per currency, GST is rupees only", () => {
  const refunds = [
    { amountMinor: 118_000, currency: "INR", gstInrMinor: 18_000 },
    { amountMinor: 10_000, currency: "USD", gstInrMinor: 0 },
    { amountMinor: 59_000, currency: "INR", gstInrMinor: 9_000 },
  ];
  const t = refundTotalsSplit(refunds as never, { inr: 1_000_000, usd: 50_000 });
  assert.deepEqual(t.refunded, { inr: 177_000, usd: 10_000 });
  assert.deepEqual(t.net, { inr: 823_000, usd: 40_000 });
  assert.equal(t.gstMinor, 27_000);
});

test("nothing in, zeros out", () => {
  assert.deepEqual(moneyTotalsSplit([], []).received, { inr: 0, usd: 0 });
});

import { gstTotalsOfRows, withGst } from "./receivables-split.ts";

test("withGst splits each received row by its own buyer; unpaid and outgoing rows get none; totals add up", () => {
  const rows = [
    { id: "order:o1", status: "received", source: "company", amountMinor: 118_000, currency: "INR" },
    { id: "order:o2", status: "received", source: "company", amountMinor: 118_000, currency: "INR" },
    { id: "order:o3", status: "received", source: "company", amountMinor: 50_000, currency: "USD" },
    { id: "fee:f1", status: "received", source: "candidate", amountMinor: 249_900, currency: "INR" },
    { id: "college_batch:b1", status: "received", source: "college", amountMinor: 2_400_000, currency: "INR" },
    { id: "due:p1", status: "due", source: "company", amountMinor: 999_999, currency: "INR" },
  ];
  const buyers: Record<string, { state?: string; gstin?: string; pincode?: string }> = {
    o1: { state: "Rajasthan" },
    o2: { gstin: "29AAAAA0000A1Z5" },
    o3: { state: "Rajasthan" },
    f1: { pincode: "400001" },
    b1: { gstin: "08AAAAA0000A1Z5" },
  };
  const out = withGst(rows as never, (id) => buyers[id.split(":")[1]]);
  assert.deepEqual(out.map((r) => r.gst?.mode), ["intra", "inter", "export", "inter", "intra", undefined]);
  const t = gstTotalsOfRows(out);
  assert.ok(t.cgstMinor > 0 && t.sgstMinor > 0 && t.igstMinor > 0);
  assert.equal(t.cgstMinor + t.sgstMinor + t.igstMinor, t.totalMinor);
  // The dollar export adds nothing; the unpaid "due" row adds nothing.
  const inr = 118_000 * 2 + 249_900 + 2_400_000;
  assert.ok(Math.abs(t.totalMinor - (inr - Math.round(118_000 / 1.18) * 2 - Math.round(249_900 / 1.18) - Math.round(2_400_000 / 1.18))) <= 1);
});
