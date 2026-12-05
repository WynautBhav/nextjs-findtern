import { test } from "node:test";
import assert from "node:assert/strict";

import { orderRefunds, extraRefundsOf } from "../../refund-accounting.ts";
import { refundCases, refundCasesSummary, notHiredShare, type CaseCredit, type CaseOrder, type CaseProposal, type RefundCase } from "./employer-refund-cases.ts";

const PAID_AT = "2026-11-10T06:00:00.000Z";
let k = 0;
function order(over: Partial<CaseOrder> & { raw?: Record<string, unknown> } = {}): CaseOrder {
  k += 1;
  return { id: `o${k}`, orderId: `order_${k}`, employerId: `e${k}`, company: `Co ${k}`, email: `c${k}@co.example`, phone: null, status: "paid", amountMinor: 1_000_000, currency: "INR", gateway: "razorpay", paidAt: PAID_AT, createdAt: PAID_AT, raw: { notes: { proposalIds: [`p${k}`] } }, pro: false, candidates: "Asha K", ...over };
}
const prop = (id: string, over: Partial<CaseProposal> = {}): CaseProposal => ({ id, status: "hired", hiredAt: "2026-11-10T06:00:01.000Z", candidate: id, weightMinor: 500_000, ...over });
function credit(over: Partial<CaseCredit> = {}): CaseCredit {
  k += 1;
  return { id: `c${k}`, employerId: `e${k}`, company: `Co ${k}`, email: null, phone: null, candidate: "Ravi S", month: "Oct 2026 · Month 1", status: "pending", amountMinor: 236_000, currency: "INR", hoursPaid: 160, hoursWorked: 140, reason: null, referenceId: null, createdAt: "2026-11-01T06:00:00.000Z", resolvedAt: null, ...over };
}
const refund = (id: string, amountMinor: number, extra: Record<string, unknown> = {}) => ({ id, amountMinor, status: "processed", at: "2026-11-20", ...extra });

/** 24+ cases over every kind and status, the "tested with 20+ rows" fixture. */
function fixture() {
  k = 0;
  const proposals = new Map<string, CaseProposal>();
  const orders: CaseOrder[] = [];
  // 1-12: plain hired orders, final (12 rows, so a 10-row page has a second page).
  for (let i = 0; i < 12; i++) {
    const o = order();
    proposals.set(`p${k}`, prop(`p${k}`));
    orders.push(o);
  }
  // A plain order refunded by choice (partial, manual, with reason).
  const goodwill = order({ raw: { notes: { proposalIds: ["gw"] }, refunds: [refund("manual_k1", 200_000, { source: "manual", reference: "UTR1", reason: "Goodwill" })] } });
  proposals.set("gw", prop("gw"));
  // A Pro order.
  const pro = order({ pro: true, candidates: "", raw: {} });
  // Duplicate payment, not yet returned; and one already returned by the gateway.
  const dup = order({ raw: { notes: { proposalIds: ["d1"] }, duplicatePayments: [{ paymentId: "pay_dup1", amountMinor: 1_000_000, currency: "INR", firstPaymentId: "pay_x", at: "2026-11-11T06:00:00.000Z" }] } });
  const dupBack = order({ raw: { notes: { proposalIds: ["d2"] }, duplicatePayments: [{ paymentId: "pay_dup2", amountMinor: 500_000, currency: "INR", at: "2026-11-11T06:00:00.000Z" }], extraRefunds: [{ id: "rfnd_9", paymentId: "pay_dup2", amountMinor: 500_000, status: "processed", currency: "INR" }] } });
  proposals.set("d1", prop("d1"));
  proposals.set("d2", prop("d2"));
  // Refused for amount (order never settled) and for currency (paid $ on a ₹ order); one with no amount at all.
  const mism = order({ status: "created", paidAt: null, raw: { amountMismatches: [{ paymentId: "pay_m1", reason: "amount_mismatch", expectedMinor: 1_000_000, paidMinor: 900_000, expectedCurrency: "INR", paidCurrency: "INR", at: "2026-11-12T06:00:00.000Z" }] } });
  const mismCur = order({ status: "created", paidAt: null, raw: { amountMismatches: [{ paymentId: "pay_m2", reason: "currency_mismatch", expectedMinor: 1_000_000, paidMinor: 12_000, expectedCurrency: "INR", paidCurrency: "USD" }] } });
  const mismNone = order({ status: "created", paidAt: null, raw: { amountMismatches: [{ paymentId: "pay_m3", reason: "amount_missing", expectedMinor: 1_000_000, paidMinor: null, expectedCurrency: "INR", paidCurrency: null }] } });
  // Not all hired: 2 offers (weights 3:1), the bigger one withdrawn before settle.
  const nh = order({ amountMinor: 2_000_000, raw: { notes: { proposalIds: ["n1", "n2"] }, needsReview: { reason: "not_all_hired", expected: 2, hired: 1 } } });
  proposals.set("n1", prop("n1", { status: "withdrawn", hiredAt: null, weightMinor: 1_500_000 }));
  proposals.set("n2", prop("n2", { weightMinor: 500_000 }));
  // Not all hired, already refunded in full; and a USD one partly refunded.
  const nhDone = order({ amountMinor: 1_000_000, raw: { notes: { proposalIds: ["n3", "n4"] }, needsReview: { reason: "not_all_hired", expected: 2, hired: 1 }, refunds: [refund("rf_nh", 500_000)] } });
  proposals.set("n3", prop("n3", { status: "expired", hiredAt: null }));
  proposals.set("n4", prop("n4"));
  const nhUsd = order({ currency: "USD", amountMinor: 200_000, raw: { notes: { proposalIds: ["n5", "n6"] }, needsReview: { reason: "not_all_hired", expected: 2, hired: 1 }, refunds: [refund("rf_nhu", 50_000)] } });
  proposals.set("n5", prop("n5", { status: "hired", hiredAt: "2026-10-01T00:00:00.000Z" })); // hired by an earlier order
  proposals.set("n6", prop("n6"));
  // A month paid out of turn.
  const month = order({ raw: { notes: { proposalIds: ["mm"], dueProposalIds: ["mm"] }, needsReview: { reason: "month_mismatch", lines: [] } } });
  orders.push(goodwill, pro, dup, dupBack, mism, mismCur, mismNone, nh, nhDone, nhUsd, month);
  // Surplus credits: pending, rolled over, refunded (on order 1, recorded under its credit key), dismissed.
  const c1 = credit();
  const c2 = credit({ status: "rolled_over" });
  const c3 = credit({ status: "refunded", referenceId: "UTRC3", employerId: orders[0].employerId });
  const c4 = credit({ status: "dismissed", reason: "Intern on leave, agreed" });
  const o1 = orders[0];
  o1.raw = { ...(o1.raw as object), refunds: [refund(`manual_credit_${c3.id}`, 236_000, { source: "manual", reference: "UTRC3" })] };
  return { input: { orders, proposals, credits: [c1, c2, c3, c4] }, ids: { goodwill, pro, dup, dupBack, mism, mismCur, mismNone, nh, nhDone, nhUsd, month, o1, c1, c2, c3, c4 } };
}
const byKey = (rows: RefundCase[], key: string) => rows.find((r) => r.key === key)!;

test("every case gets the status its rule says, with 20+ rows", () => {
  const { input, ids } = fixture();
  const rows = refundCases(input);
  assert.ok(rows.length >= 24, `${rows.length} rows`);
  const s = (key: string) => byKey(rows, key).status;
  assert.equal(s(`order:${ids.o1.id}`), "not_refundable", "a surplus refund on the order is the surplus row's, not the order's");
  assert.equal(s(`order:${ids.goodwill.id}`), "refunded");
  assert.equal(byKey(rows, `order:${ids.goodwill.id}`).why, "Goodwill");
  assert.equal(byKey(rows, `order:${ids.pro.id}`).why, "Findtern Pro: non-refundable");
  assert.equal(s(`extra:${ids.dup.id}:pay_dup1`), "to_refund");
  assert.equal(s(`extra:${ids.dupBack.id}:pay_dup2`), "refunded");
  assert.equal(s(`extra:${ids.mism.id}:pay_m1`), "to_refund");
  assert.equal(byKey(rows, `extra:${ids.mismCur.id}:pay_m2`).currency, "USD", "a dollar payment on a rupee order goes back in dollars");
  assert.equal(byKey(rows, `extra:${ids.mismNone.id}:pay_m3`).owedMinor, null, "no amount from the gateway: unknown, not zero");
  assert.equal(s(`order:${ids.nh.id}`), "to_refund");
  assert.equal(s(`order:${ids.nhDone.id}`), "refunded");
  assert.equal(s(`order:${ids.nhUsd.id}`), "to_refund");
  assert.equal(s(`order:${ids.month.id}`), "check");
  assert.equal(s(`credit:${ids.c1.id}`), "to_refund");
  assert.equal(s(`credit:${ids.c2.id}`), "credited");
  assert.equal(s(`credit:${ids.c3.id}`), "refunded");
  assert.equal(byKey(rows, `credit:${ids.c3.id}`).refunds[0].reference, "UTRC3");
  assert.equal(s(`credit:${ids.c4.id}`), "not_refundable");
  assert.equal(byKey(rows, `credit:${ids.c4.id}`).why, "Intern on leave, agreed");
  // No order shows twice: a flagged order is one row, never also a plain "order" row.
  const orderKeys = rows.filter((r) => r.key.startsWith("order:")).map((r) => r.key);
  assert.equal(new Set(orderKeys).size, orderKeys.length);
  // Urgent first.
  assert.deepEqual([...new Set(rows.map((r) => r.status))], ["to_refund", "check", "refunded", "credited", "not_refundable"]);
});

test("not hired: the share follows each offer's list charge, and an offer hired by an earlier order counts as not hired by this one", () => {
  const { input, ids } = fixture();
  const rows = refundCases(input);
  const nh = byKey(rows, `order:${ids.nh.id}`);
  assert.equal(nh.owedMinor, 1_500_000, "₹20,000 × 15,000 / 20,000");
  assert.equal(nh.leftMinor, 1_500_000);
  assert.equal(nh.why, "Paid for 2 offers, 1 not hired");
  const usd = byKey(rows, `order:${ids.nhUsd.id}`);
  assert.equal(usd.owedMinor, 100_000, "$2,000 × 1/2: n5 was hired before this order was paid");
  assert.equal(usd.leftMinor, 50_000, "$500 already refunded");
  assert.equal(notHiredShare(ids.nhDone, input.proposals).owedMinor, 500_000);
});

test("when settlement's count and the offers disagree, settlement's count wins with equal shares", () => {
  const o: CaseOrder = { ...fixture().ids.nh, raw: { notes: { proposalIds: ["a", "b", "c"] }, needsReview: { reason: "not_all_hired", expected: 3, hired: 1 } } };
  const share = notHiredShare(o, new Map([["a", prop("a")], ["b", prop("b")], ["c", prop("c")]]));
  assert.equal(share.missed, 2);
  assert.equal(share.owedMinor, Math.round((2_000_000 * 2) / 3));
});

test("₹ and $ are never added: totals are Money, and To refund adds only what is left", () => {
  const { input } = fixture();
  const rows = refundCases(input);
  const s = refundCasesSummary(rows, "2026-12-04");
  // ₹: dup 10,000 + mism 9,000 + nh 15,000 + surplus 2,360 = 36,360. $: currency-mismatch $120 + nhUsd $500 left.
  assert.deepEqual(s.toRefund, { inr: 1_000_000 + 900_000 + 1_500_000 + 236_000, usd: 12_000 + 50_000 });
  assert.equal(s.unknown, 1);
  assert.equal(s.counts.all, rows.length);
  assert.equal(Object.entries(s.counts).filter(([key]) => key !== "all").reduce((n, [, v]) => n + v, 0), rows.length, "the status pills add up to All");
});

test("Refunded so far equals every refund on the orders plus every extra-payment refund, each counted once", () => {
  const { input } = fixture();
  const rows = refundCases(input);
  const s = refundCasesSummary(rows, "2026-12-04");
  let inr = 0;
  let usd = 0;
  for (const o of input.orders) {
    const v = orderRefunds(o);
    const extra = extraRefundsOf(o.raw).reduce((n, e) => n + e.amountMinor, 0);
    if (o.currency === "USD") usd += v.refundedMinor + extra;
    else inr += v.refundedMinor + extra;
  }
  assert.deepEqual(s.refunded, { inr, usd });
});

test("the Razorpay last day is 180 days after payment, and only on Razorpay cases", () => {
  const { input, ids } = fixture();
  const rows = refundCases(input);
  assert.equal(byKey(rows, `order:${ids.nh.id}`).gatewayUntil, "2027-05-09");
  assert.equal(byKey(rows, `credit:${ids.c1.id}`).gatewayUntil, null);
  const bank = refundCases({ ...input, orders: [{ ...ids.nh, gateway: "manual" }] });
  assert.equal(bank[0].gatewayUntil, null);
});

test("an unpaid order with no extra payment, a free order and a zero order are not cases", () => {
  k = 100;
  const rows = refundCases({ orders: [order({ status: "created", paidAt: null }), order({ amountMinor: 0 }), order({ status: "failed" })], proposals: new Map(), credits: [] });
  assert.deepEqual(rows, []);
});

test("a fully refunded plain order offers no Record refund; a not-refundable one still can be refunded by choice", () => {
  const { input, ids } = fixture();
  const rows = refundCases(input);
  const done = byKey(rows, `order:${ids.nhDone.id}`);
  assert.equal(done.status, "refunded");
  assert.equal(done.leftMinor, 0, "its share is back; the form would cap at ₹0");
  assert.equal(done.action, null, "so there is no button that opens a form nothing can be saved on");
  const full = refundCases({ orders: [{ ...ids.goodwill, raw: { refunds: [refund("r", 1_000_000)] } }], proposals: input.proposals, credits: [] });
  assert.equal(full[0].action, null);
  assert.equal(full[0].leftMinor, 0);
  assert.equal(byKey(rows, `order:${ids.pro.id}`).action, "order");
});

test("an offer with no list charge does not make its share free: the share falls back to equal parts", () => {
  const { ids } = fixture();
  const o: CaseOrder = { ...ids.nh, raw: { notes: { proposalIds: ["z1", "z2"] }, needsReview: { reason: "not_all_hired", expected: 2, hired: 1 } } };
  const share = notHiredShare(o, new Map([["z1", prop("z1", { status: "withdrawn", hiredAt: null, weightMinor: 0 })], ["z2", prop("z2", { weightMinor: 900_000 })]]));
  assert.equal(share.owedMinor, 1_000_000);
});

test("a not-hired order that also paid a running month is not split by guess: a person checks it", () => {
  const { ids } = fixture();
  const o: CaseOrder = { ...ids.nh, amountMinor: 3_000_000, raw: { notes: { proposalIds: ["a", "b", "m"], dueProposalIds: ["m"] }, needsReview: { reason: "not_all_hired", expected: 2, hired: 1 } } };
  const proposals = new Map([["a", prop("a", { status: "withdrawn", hiredAt: null, weightMinor: 1_000_000 })], ["b", prop("b", { weightMinor: 1_000_000 })], ["m", prop("m", { weightMinor: 1_000_000 })]]);
  const share = notHiredShare(o, proposals);
  assert.equal(share.mixed, true);
  assert.equal(share.owedMinor, 0, "₹15,000 by list charge would be wrong: ₹10,000 of the ₹30,000 is the other month");
  const [row] = refundCases({ orders: [o], proposals, credits: [] });
  assert.equal(row.status, "check");
  assert.equal(row.owedMinor, null);
  assert.equal(row.leftMinor, 3_000_000, "the form still caps at what the order took");
  assert.equal(refundCasesSummary([row], "2026-12-04").toRefund.inr, 0);
});

test("a manual refund whose key only looks like a surplus key stays on its order and is counted once", () => {
  const { input } = fixture();
  const stray = { ...input.orders[2], raw: { ...(input.orders[2].raw as object), refunds: [refund("manual_credit_nope", 100_000, { source: "manual", reference: "UTRX" })] } };
  const orders = input.orders.map((o) => (o.id === stray.id ? stray : o));
  const rows = refundCases({ ...input, orders });
  const row = byKey(rows, `order:${stray.id}`);
  assert.equal(row.refundedMinor, 100_000);
  assert.equal(row.status, "refunded");
  assert.equal(refundCasesSummary(rows, "2026-12-04").refunded.inr, refundCasesSummary(refundCases(input), "2026-12-04").refunded.inr + 100_000);
});

test("an extra payment with no amount that was partly returned leaves To refund for Check, and Unknown does not stay counted", () => {
  const o = order({ status: "created", paidAt: null, raw: { amountMismatches: [{ paymentId: "pay_n", reason: "amount_missing", paidMinor: null, paidCurrency: null }], extraRefunds: [{ id: "rf_n", paymentId: "pay_n", amountMinor: 50_000, status: "processed", currency: "INR" }] } });
  const [row] = refundCases({ orders: [o], proposals: new Map(), credits: [] });
  assert.equal(row.status, "check");
  assert.equal(row.refundedMinor, 50_000);
  assert.equal(row.action, "extra");
  assert.equal(refundCasesSummary([row], "2026-12-04").unknown, 0);
});

test("an order marked partly refunded with no amounts is Check, not Not refundable, and shows no invented refund", () => {
  const o = order({ status: "partially_refunded", raw: { notes: { proposalIds: ["q"] } } });
  const [row] = refundCases({ orders: [o], proposals: new Map(), credits: [] });
  assert.equal(row.status, "check");
  assert.equal(row.refundedMinor, 0);
  assert.equal(row.refunds.length, 0);
  const full = refundCases({ orders: [{ ...o, status: "refunded" }], proposals: new Map(), credits: [] })[0];
  assert.equal(full.status, "refunded");
  assert.equal(full.refundedMinor, 1_000_000);
});

test("one refund is never on two rows: a surplus refund is the surplus row's, an order's own refund is the order row's", () => {
  const { input } = fixture();
  const rows = refundCases(input);
  const sum = rows.reduce((n, r) => (r.currency === "INR" ? n + r.refundedMinor : n), 0);
  let expected = 0;
  for (const o of input.orders) if (o.currency !== "USD") expected += orderRefunds(o).refundedMinor + extraRefundsOf(o.raw).reduce((n, e) => n + e.amountMinor, 0);
  assert.equal(sum, expected);
});

test("one Refunds list: only plain paid orders with nothing owed or refunded drop out; each status has a pill", async () => {
  const { caseInRefundList, CASE_LIST_STATE, REFUND_STATUSES } = await import("./employer-refund-cases.ts");
  assert.equal(caseInRefundList({ kind: "order", status: "not_refundable", refundedMinor: 0 }), false);
  assert.equal(caseInRefundList({ kind: "order", status: "refunded", refundedMinor: 500 }), true);
  assert.equal(caseInRefundList({ kind: "order", status: "not_refundable", refundedMinor: 100 }), true);
  for (const kind of ["duplicate", "mismatch", "not_hired", "month", "surplus"] as const) for (const status of REFUND_STATUSES) assert.equal(caseInRefundList({ kind, status, refundedMinor: 0 }), true, `${kind} ${status}`);
  assert.deepEqual(Object.keys(CASE_LIST_STATE).sort(), [...REFUND_STATUSES].sort());
  assert.equal(CASE_LIST_STATE.check, "refund");
  assert.equal(CASE_LIST_STATE.credited, "refunded");
});

test("an open credit for a month the hours list shows is not listed twice; other months and closed credits stay", async () => {
  const { coveredByHours } = await import("./employer-refund-cases.ts");
  const hours = [
    { proposalId: "p1", plan: "monthly", month: 2, state: "refund" },
    { proposalId: "p2", plan: "upfront", month: 1, state: "none" },
    { proposalId: "p4", plan: "monthly", month: 1, state: "waiting" },
  ];
  const c = (proposalId: string, month: number, status: "to_refund" | "check" | "refunded" | "credited" | "not_refundable" = "to_refund") => ({ status, hireMonth: { proposalId, month } });
  assert.equal(coveredByHours(c("p1", 2), hours), true); // same hire, same month
  assert.equal(coveredByHours(c("p1", 1), hours), false); // an earlier month: still owed, listed
  assert.equal(coveredByHours(c("p2", 3), hours), true); // upfront: the hours row covers the whole contract
  assert.equal(coveredByHours(c("p3", 2), hours), false); // a hire not on the hours list
  assert.equal(coveredByHours(c("p1", 2, "refunded"), hours), false); // history stays
  assert.equal(coveredByHours({ status: "to_refund", hireMonth: null }, hours), false); // not a credit
  assert.equal(coveredByHours(c("p4", 1), hours), false); // the hours row still waits on its timesheet: the credit stays
});
