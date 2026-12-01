import assert from "node:assert/strict";
import { test } from "node:test";

import { hiringFee, paidState, paymentChannel, paymentKind, paymentMetaByOrder, type LinkedProposal } from "./payment-kind.ts";

const intern = (id: string, driveId: string | null = null, currency = "INR"): LinkedProposal => ({
  proposalId: id,
  driveId,
  currency,
  offerDetails: { monthlyAmount: 20000, duration: "3m", startDate: "2026-06-01" },
});
const fullTime = (id: string, driveId: string | null = null, currency = "INR"): LinkedProposal => ({
  proposalId: id,
  driveId,
  currency,
  offerDetails: { fullTimeOffer: { annualCtc: 600000, jobTitle: "Analyst" } },
});
const order = (ids: string[], extra: Record<string, unknown> = {}, status = "paid", currency = "INR") => ({
  status,
  currency,
  raw: { notes: { proposalIds: ids, ...extra } },
});
const pro = { status: "paid", currency: "INR", raw: { kind: "employer_subscription", periodDays: 365, notes: { proposalIds: [] } } };

test("kind: internship, full-time and a mixed cart", () => {
  assert.equal(paymentKind(order(["a", "b"]), [intern("a"), intern("b")]), "Internship");
  assert.equal(paymentKind(order(["f"]), [fullTime("f")]), "Full-time");
  assert.equal(paymentKind(order(["a", "f"]), [intern("a"), fullTime("f")]), "Mixed");
});

test("kind: a Pro subscription is Pro even with stray links; an order with no hires is Other", () => {
  assert.equal(paymentKind(pro, []), "Pro subscription");
  assert.equal(paymentKind(pro, [intern("a")]), "Pro subscription");
  assert.equal(paymentKind(order([]), []), "Other");
  assert.equal(paymentKind({ status: "paid", raw: { kind: "manual_invoice" } }, []), "Other");
});

test("kind: a hire whose proposal is gone is ignored; the rest decide", () => {
  assert.equal(paymentKind(order(["a", "gone"]), [intern("a")]), "Internship");
});

test("channel: Drive only when every hire has a drive, Normal when none, Mixed when both", () => {
  assert.equal(paymentChannel(order(["a", "b"]), [intern("a", "d1"), fullTime("b", "d2")]), "Drive");
  assert.equal(paymentChannel(order(["a", "b"]), [intern("a"), intern("b", null)]), "Normal");
  assert.equal(paymentChannel(order(["a", "b", "c"]), [intern("a", "d1"), intern("b"), intern("c", "d1")]), "Mixed");
  assert.equal(paymentChannel(order(["a"]), [intern("a", "  ")]), "Normal");
});

test("channel: null for Pro and for an order with no hires", () => {
  assert.equal(paymentChannel(pro, []), null);
  assert.equal(paymentChannel(pro, [intern("a", "d1")]), null);
  assert.equal(paymentChannel(order([]), []), null);
});

test("hiring fee: the sum of what the order recorded per hire, in the order's own minor units", () => {
  const o = order(["a", "b", "f"], { perHireFeeMinor: { a: 500_000, b: 250_000, f: 0 } });
  assert.equal(hiringFee(o), 750_000);
  const usd = order(["a"], { perHireFeeMinor: { a: 5_000 } }, "paid", "USD");
  assert.equal(hiringFee(usd), 5_000);
});

test("hiring fee: a free band records 0; nothing recorded stays null (never a made-up fee)", () => {
  assert.equal(hiringFee(order(["a"], { perHireFeeMinor: { a: 0 } })), 0);
  assert.equal(hiringFee(order(["a"])), null);
  assert.equal(hiringFee(order(["a"], { perHireFeeMinor: {} })), null);
  assert.equal(hiringFee(pro), null);
});

test("hiring fee: only this order's hires count, and the legacy raw.order.notes shape is read", () => {
  const o = { status: "paid", raw: { order: { notes: { proposalIds: ["a"], perHireFeeMinor: { a: 100, other: 999 } } } } };
  assert.equal(hiringFee(o), 100);
});

test("paid state: money received is Paid, everything else Pending", () => {
  for (const s of ["paid", "refunded", "partially_refunded", "PAID"]) assert.equal(paidState({ status: s }), "Paid", s);
  for (const s of ["created", "failed", "abandoned", "", "attempted"]) assert.equal(paidState({ status: s }), "Pending", s);
});

test("meta by order: one pass over many orders, links from the junction and the order's own ids", () => {
  const orders = [
    { id: "o1", ...order(["a", "f"], { perHireFeeMinor: { a: 500_000 } }) },
    { id: "o2", ...order(["b"], {}, "created") },
    { id: "o3", ...pro },
    // legacy order: ids only in the junction table
    { id: "o4", status: "paid", currency: "INR", raw: {} },
  ];
  const proposals = [intern("a", "d1"), fullTime("f"), intern("b"), intern("c", "d9")];
  const meta = paymentMetaByOrder(orders, [{ paymentId: "o4", proposalId: "c" }], proposals);
  assert.deepEqual(meta.get("o1"), { kind: "Mixed", channel: "Mixed", hiringFeeMinor: 500_000, paidState: "Paid" });
  assert.deepEqual(meta.get("o2"), { kind: "Internship", channel: "Normal", hiringFeeMinor: null, paidState: "Pending" });
  assert.deepEqual(meta.get("o3"), { kind: "Pro subscription", channel: null, hiringFeeMinor: null, paidState: "Paid" });
  assert.deepEqual(meta.get("o4"), { kind: "Internship", channel: "Drive", hiringFeeMinor: null, paidState: "Paid" });
  assert.equal(meta.size, 4);
});
