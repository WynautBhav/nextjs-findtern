import assert from "node:assert/strict";
import { test } from "node:test";

import { buildSubscriptionRows, filterCounts, filterSubscriptionRows, subscriptionSummary, subscriptionsCsv, type SubscriptionPaymentInput } from "./admin-list.ts";
import { SUBSCRIPTION_DEFAULTS } from "../employer-subscription.ts";

const DAY = 86_400_000;
const NOW = new Date("2026-12-01T10:00:00.000Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const pay = (id: string, employerId: string, over: Partial<SubscriptionPaymentInput> = {}): SubscriptionPaymentInput => ({
  id, employerId, orderId: `order_${id}`, gateway: "razorpay", status: "paid", amountMinor: 1_180_000, currency: "INR",
  paidAt: ago(10), raw: { kind: "employer_subscription", periodDays: 365 }, ...over,
});
const employers = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, name: `Co ${id}`, companyEmail: `${id}@x.test` }));

// a: 340 days into a year = ~25 left (expiring). b: just bought (active). c: ended 5 days ago (lapsed). d: ended 100 days ago.
// e: USD, expiring. f: waived promo, active.
const payments: SubscriptionPaymentInput[] = [
  pay("1", "a", { paidAt: ago(340) }),
  pay("2", "b", { paidAt: ago(2), amountMinor: 590_000 }),
  pay("3", "c", { paidAt: ago(370) }),
  pay("4", "d", { paidAt: ago(465) }),
  pay("5", "e", { paidAt: ago(345), amountMinor: 10_000, currency: "USD" }),
  pay("6", "f", { paidAt: ago(1), amountMinor: 0, gateway: "promo_full_waiver" }),
  // a renews a long time ago too: an older paid order of b counts in revenue but is not the row's fee
  pay("7", "b", { paidAt: ago(400), amountMinor: 1_180_000 }),
];
const rows = () => buildSubscriptionRows({ employers, payments, overrides: {}, config: SUBSCRIPTION_DEFAULTS, now: NOW });

test("row: fee paid ex-GST and the GST are split out of the amount paid", () => {
  const b = rows().find((r) => r.employerId === "b")!;
  assert.equal(b.amountMinor, 590_000);
  assert.equal(b.feeExGstMinor, 500_000);
  assert.equal(b.gstMinor, 90_000);
  const e = rows().find((r) => r.employerId === "e")!;
  assert.equal(e.feeExGstMinor, 10_000, "USD carries no GST");
  assert.equal(e.gstMinor, 0);
});

test("row: a waived or manual row has no fee, never a made-up one", () => {
  const f = rows().find((r) => r.employerId === "f")!;
  assert.equal(f.feeExGstMinor, 0);
  assert.equal(f.gstMinor, 0);
  const manual = buildSubscriptionRows({
    employers, payments: [], overrides: { a: { grantedUntil: new Date(NOW.getTime() + 90 * DAY).toISOString(), grantedAt: NOW.toISOString(), by: "x", note: "" } },
    config: SUBSCRIPTION_DEFAULTS, now: NOW,
  });
  assert.equal(manual[0].feeExGstMinor, null);
  assert.equal(manual[0].gstMinor, null);
});

test("summary tiles match the tab counts and the list they open", () => {
  const all = rows();
  const s = subscriptionSummary(all, payments, NOW);
  const counts = filterCounts(all, NOW);
  assert.equal(s.active, counts.active);
  assert.equal(s.expiring, counts.expiring);
  assert.equal(s.expired, counts.expired);
  assert.equal(s.active, 4, "a, b, e, f hold access");
  assert.equal(s.expiring, 2, "a and e end within 30 days");
  assert.equal(s.expired, 2, "c and d have lapsed");
  assert.equal(s.renewals, counts.renewals);
  assert.equal(s.renewals, 3, "a, e (expiring) and c (lapsed 5 days ago); d is older than 30 days");
});

test("revenue is ex-GST, every paid order, one figure per currency and never summed across them", () => {
  const s = subscriptionSummary(rows(), payments, NOW);
  // INR orders that moved money: 1,180,000 x5 (1,3,4,7, and a=1) -> a,c,d,b-old = 4 x 1,000,000 ex GST, plus b 500,000.
  assert.deepEqual(s.revenue.INR, { exGstMinor: 4 * 1_000_000 + 500_000, gstMinor: 4 * 180_000 + 90_000 });
  assert.deepEqual(s.revenue.USD, { exGstMinor: 10_000, gstMinor: 0 });
});

test("revenue: unpaid, waived and zero orders add nothing", () => {
  const s = subscriptionSummary([], [pay("x", "a", { status: "created" }), pay("y", "a", { gateway: "promo_full_waiver", amountMinor: 0 }), pay("z", "a", { amountMinor: 0 })], NOW);
  assert.deepEqual(s.revenue, {});
});

test("revenue is net of refunds: a partly refunded order counts what was kept, a fully refunded one nothing", () => {
  const partly = pay("r1", "a", { status: "partially_refunded", raw: { kind: "employer_subscription", refunds: [{ id: "rf1", amountMinor: 590_000, status: "processed" }] } });
  const fully = pay("r2", "b", { status: "refunded", raw: { kind: "employer_subscription", refunds: [{ id: "rf2", amountMinor: 1_180_000, status: "processed" }] } });
  const s = subscriptionSummary([], [partly, fully], NOW);
  assert.deepEqual(s.revenue.INR, { exGstMinor: 500_000, gstMinor: 90_000 });
});

test("revenue leaves out the internal test employer", () => {
  const s = subscriptionSummary([], [pay("t1", "test-co"), pay("t2", "a")], NOW, [], new Set(["test-co"]));
  assert.deepEqual(s.revenue.INR, { exGstMinor: 1_000_000, gstMinor: 180_000 });
});

test("renewals filter lists exactly the expiring and the recently lapsed", () => {
  const list = filterSubscriptionRows(rows(), { status: "renewals", now: NOW });
  assert.deepEqual(list.map((r) => r.employerId).sort(), ["a", "c", "e"]);
});

test("CSV carries the fee ex-GST and GST columns", () => {
  const csv = subscriptionsCsv(rows());
  const [head, ...lines] = csv.trim().split("\n");
  assert.match(head, /Fee ex-GST/);
  assert.match(head, /GST/);
  assert.equal(lines.length, rows().length);
});

// ── wave 2: GST split on each company's own state, a Currency filter, a promo audit in the CSV ──

const located = [
  { id: "a", name: "Co a", companyEmail: "a@x.test", state: "Rajasthan" },
  { id: "b", name: "Co b", companyEmail: "b@x.test", state: "Karnataka" },
  { id: "e", name: "Co e", companyEmail: "e@x.test", country: "United States" },
];
const locatedRows = () => buildSubscriptionRows({ employers: located, payments, overrides: {}, config: SUBSCRIPTION_DEFAULTS, now: NOW });

test("a row's GST is split by the company's own state: CGST + SGST in Rajasthan, IGST elsewhere, none in dollars", () => {
  const byId = (id: string) => locatedRows().find((r) => r.employerId === id)!;
  assert.deepEqual([byId("b").cgstMinor, byId("b").sgstMinor, byId("b").igstMinor], [0, 0, 90_000]);
  // a's newest order is ₹11,800 paid from Rajasthan.
  assert.deepEqual([byId("a").cgstMinor, byId("a").sgstMinor, byId("a").igstMinor], [90_000, 90_000, 0]);
  assert.deepEqual([byId("e").cgstMinor, byId("e").sgstMinor, byId("e").igstMinor], [0, 0, 0]);
  for (const r of locatedRows()) assert.equal((r.cgstMinor ?? 0) + (r.sgstMinor ?? 0) + (r.igstMinor ?? 0), r.gstMinor ?? 0, "the parts add up to the GST");
});

test("the summary adds GST by segment over every paid order, rupees only", () => {
  const s = subscriptionSummary(locatedRows(), payments, NOW, located);
  // a ₹11,800 (Rajasthan: 900 + 900), b ₹5,900 and ₹11,800 (Karnataka: IGST 900 + 1,800), c and d ₹11,800 each with no profile here
  // (an unknown state is IGST: 1,800 each); the waiver and the dollar order add nothing.
  assert.deepEqual(s.gst, { cgstMinor: 90_000, sgstMinor: 90_000, igstMinor: 90_000 + 180_000 + 180_000 + 180_000, totalMinor: 810_000 });
  assert.deepEqual(Object.keys(s.revenue).sort(), ["INR", "USD"], "rupee and dollar revenue stay apart");
});

test("the Currency filter keeps the rows paid in that currency", () => {
  const all = locatedRows();
  const inr = filterSubscriptionRows(all, { status: "all", currency: "INR", now: NOW });
  const usd = filterSubscriptionRows(all, { status: "all", currency: "USD", now: NOW });
  assert.deepEqual(usd.map((r) => r.employerId), ["e"]);
  assert.ok(inr.every((r) => r.currency === "INR"));
  assert.equal(filterSubscriptionRows(all, { status: "all", now: NOW }).length, all.length);
});

test("the CSV adds CGST, SGST, IGST, GST type and the promo audit after the old columns", () => {
  const withPromo = [pay("9", "b", { paidAt: ago(1), amountMinor: 530_000, raw: { kind: "employer_subscription", periodDays: 365, promo: { promoCode: "PRO10", discountMinor: 60_000 } } })];
  const csv = subscriptionsCsv(buildSubscriptionRows({ employers: located, payments: withPromo, overrides: {}, config: SUBSCRIPTION_DEFAULTS, now: NOW }));
  const [head, body] = csv.replace("﻿", "").trimEnd().split("\r\n").map((l) => l.split(","));
  assert.deepEqual(head.slice(-9), ["Note", "CGST", "SGST", "IGST", "GST type", "Code applied", "Discount %", "Discount", "Net payable"]);
  const at = (h: string) => body[head.indexOf(h)];
  assert.deepEqual([at("CGST"), at("IGST"), at("GST type"), at("Code applied"), at("Discount"), at("Net payable")], ["0.00", "808.47", "IGST", "PRO10", "600.00", "5300.00"]);
});

test("invoices: every billed Pro order of the company, newest first; a waived order (no number) is left out", () => {
  const list = [
    pay("p1", "a", { paidAt: ago(400), invoiceNumber: "011125-10" }),
    pay("p2", "a", { paidAt: ago(30), invoiceNumber: "011126-20" }),
    pay("p3", "a", { paidAt: ago(10), gateway: "promo_full_waiver", amountMinor: 0, invoiceNumber: null }),
  ];
  const [row] = buildSubscriptionRows({ employers, payments: list, overrides: {}, config: SUBSCRIPTION_DEFAULTS, now: NOW });
  assert.deepEqual(row.invoices?.map((i) => [i.paymentId, i.number]), [["p2", "011126-20"], ["p1", "011125-10"]]);
  assert.equal(row.invoices?.[0].paidAt, ago(30).toISOString());
  const [granted] = buildSubscriptionRows({ employers, payments: [], overrides: { b: { grantedUntil: "2027-06-01T00:00:00.000Z", grantedAt: ago(5).toISOString(), note: "" } } as never, config: SUBSCRIPTION_DEFAULTS, now: NOW });
  assert.deepEqual(granted.invoices, []);
});
