import assert from "node:assert/strict";
import { test } from "node:test";

import { discountPct, funnelRates, monthlyFlow, promoUsage, rankBy } from "./insights.ts";
import type { BillingRecord } from "./types.ts";

const rec = (id: string, at: string | null, inr: number, usd = 0, over: Partial<BillingRecord> = {}): BillingRecord => ({
  id, title: `Payer ${id}`, subtitle: "", tag: "Razorpay", status: "paid", money: { inr, usd }, at, note: "", invoice: null, manual: null, ...over,
});

test("monthlyFlow buckets by India month, sums in and out, and lists that month's records", () => {
  const months = ["2026-10", "2026-11"];
  // 31 Oct 20:00 UTC is 1 Nov in India.
  const inRows = [rec("a", "2026-10-05T10:00:00Z", 100_00), rec("b", "2026-10-31T20:00:00Z", 250_00), rec("c", "2026-11-10T10:00:00Z", 0, 10_00), rec("d", "2025-01-01T00:00:00Z", 999_00)];
  const outRows = [rec("x", "2026-11-12T10:00:00Z", 40_00)];
  const { points, views, approx } = monthlyFlow(inRows, outRows, months);
  assert.deepEqual(points.map((p) => [p.key, p.inMinor, p.inCount, p.outMinor, p.outCount]), [
    ["2026-10", 100_00, 1, 0, 0],
    ["2026-11", 250_00 + 1000_00, 2, 40_00, 1],
  ]);
  assert.equal(approx, true);
  const nov = views.find(([k]) => k === "month:2026-11");
  assert.ok(nov);
  assert.deepEqual(nov[2].map((r) => [r.id, r.tag]), [["b", "In · Razorpay"], ["c", "In · Razorpay"], ["x", "Out · Razorpay"]]);
  // Parts add up to what the bars show: the month list holds exactly the counted rows.
  assert.equal(nov[2].length, points[1].inCount + points[1].outCount);
});

test("monthlyFlow with no rows is all zeros, not approx", () => {
  const { points, approx } = monthlyFlow([], [], ["2026-11"]);
  assert.equal(points[0].inMinor, 0);
  assert.equal(points[0].outCount, 0);
  assert.equal(approx, false);
});

test("rankBy groups, ranks by INR-equivalent money, caps at the limit and keeps each group's rows", () => {
  const rows = [
    rec("1", null, 500_00, 0, { title: "Acme Labs" }),
    rec("2", null, 0, 6_00, { title: "Blue Ltd" }), // $6 = ₹600
    rec("3", null, 300_00, 0, { title: "Acme Labs" }),
    rec("4", null, 100_00, 0, { title: "Cedar" }),
    rec("5", null, 100_00, 0, { title: "Delta" }),
  ];
  const r = rankBy(rows, (x) => x.title, (x) => x.title, 3);
  assert.deepEqual(r.rows.map((x) => [x.label, x.minor, x.count]), [["Acme Labs", 800_00, 2], ["Blue Ltd", 600_00, 1], ["Cedar", 100_00, 1]]);
  assert.equal(r.groups, 4);
  assert.equal(r.approx, true);
  assert.deepEqual(r.views[0][2].map((x) => x.id), ["1", "3"]);
  assert.equal(r.rows[0].view, "rank:0");
});

test("funnelRates gives share of the first and of the previous step, and 0 on an empty base", () => {
  assert.deepEqual(funnelRates([200, 50, 30]), [{ ofFirst: 100, ofPrev: 100 }, { ofFirst: 25, ofPrev: 25 }, { ofFirst: 15, ofPrev: 60 }]);
  assert.deepEqual(funnelRates([0, 0]), [{ ofFirst: 0, ofPrev: 100 }, { ofFirst: 0, ofPrev: 0 }]);
});

test("discountPct is the share of the pre-code price, 0 without a discount", () => {
  assert.equal(discountPct(0, 1000), 0);
  assert.equal(discountPct(250, 750), 25);
  assert.equal(discountPct(1000, 0), 100);
});

test("promoUsage bands every use once (edges go up, 100% in the last band) and ranks codes", () => {
  const r = (id: string) => rec(id, null, 0);
  const items = [
    { pct: 0, code: "A", record: r("1") },
    { pct: 9.99, code: "A", record: r("2") },
    { pct: 10, code: "B", record: r("3") },
    { pct: 55, code: "B", record: r("4") },
    { pct: 100, code: "A", record: r("5") },
  ];
  const u = promoUsage(items, "s:");
  assert.deepEqual(u.bands.map((b) => b.n), [2, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.equal(u.bands.reduce((s, b) => s + b.n, 0), u.total);
  assert.equal(u.bands[9].label, "90–100%");
  assert.deepEqual(u.codes.map((c) => [c.code, c.n, c.view]), [["A", 3, "s:code:0"], ["B", 2, "s:code:1"]]);
  assert.equal(u.avgPct, 35);
  assert.deepEqual(u.views.find(([k]) => k === "s:band:0")?.[2].map((x) => x.id), ["1", "2"]);
});
