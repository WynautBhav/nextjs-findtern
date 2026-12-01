import assert from "node:assert/strict";
import { test } from "node:test";

import type { AdminInvoiceRow } from "../invoice-rows.ts";
import type { BonusRow } from "../completion-bonus-rows.ts";
import type { GuaranteeRefundRow } from "../guarantee-refunds.ts";
import { guaranteeRefund } from "../../guarantee-refund.ts";
import { candidateInrMinor } from "./candidate-money.ts";
import { bonusRowOf, bonusesView, feeRowOf, feesView, guaranteeRowOf, guaranteeView, parseCandidateFilters, payoutRowOf, payoutsView, refundRowOf, refundsView, summarizeViews } from "./candidates.ts";

const page = { offset: 0, perPage: 25 };
const none = parseCandidateFilters({});

const fee = (o: Partial<AdminInvoiceRow> & { id: string }): AdminInvoiceRow => ({
  orderId: `o_${o.id}`, amountMinor: 118_000, currency: "INR", status: "paid", createdAt: "2026-11-01T00:00:00Z", paidAt: "2026-11-01T00:00:00Z",
  partyId: `u_${o.id}`, partyName: `Student ${o.id}`, partyEmail: `${o.id}@x.in`, buyer: { name: "x", state: "Rajasthan" }, paidBy: "self", ...o,
});

test("candidateInrMinor: rupees pass through, dollars become rupees at ₹100 = $1", () => {
  assert.equal(candidateInrMinor(250_000, "INR"), 250_000);
  assert.equal(candidateInrMinor(250_000, null), 250_000);
  assert.equal(candidateInrMinor(2_500, "USD"), 250_000);
});

test("parseCandidateFilters keeps only values the contract knows", () => {
  assert.deepEqual(parseCandidateFilters({ route: "promo", status: "completed", q: "  asha " }), { route: "promo", status: "completed", q: "asha" });
  assert.deepEqual(parseCandidateFilters({ route: "bogus", status: "paid", currency: "USD" }), { q: "" });
});

test("fee row: Rajasthan buyer splits CGST + SGST, other state IGST, promo audit on the net", () => {
  const raj = feeRowOf(fee({ id: "a" }));
  assert.equal(raj.gst.mode, "intra");
  assert.equal(raj.gst.cgstMinor + raj.gst.sgstMinor, 18_000);
  assert.equal(raj.route, "full");
  assert.equal(raj.status, "completed");
  assert.equal(raj.invoiceNumber, "FT-INT-A");
  assert.equal(raj.hasInvoice, true);
  const mh = feeRowOf(fee({ id: "b", buyer: { name: "x", state: "Maharashtra" }, paidBy: "promo", promoCode: "SAVE50", discountMinor: 118_000 }));
  assert.equal(mh.gst.mode, "inter");
  assert.equal(mh.gst.igstMinor, 18_000);
  assert.equal(mh.route, "promo");
  assert.equal(mh.promo.codeLabel, "SAVE50");
  assert.equal(mh.promo.netPayableMinor, 118_000);
});

test("fee row: a dollar payment is shown in ₹ with no GST (export)", () => {
  const r = feeRowOf(fee({ id: "u", currency: "USD", amountMinor: 1_000, buyer: { name: "x", country: "US" } }));
  assert.equal(r.amountMinor, 100_000);
  assert.equal(r.gst.mode, "export");
});

test("fees view: route and status pills equal the rows they open", () => {
  const rows = [
    feeRowOf(fee({ id: "1", paidBy: "self" })),
    feeRowOf(fee({ id: "2", paidBy: "promo" })),
    feeRowOf(fee({ id: "3", paidBy: "waived", amountMinor: 0 })),
    feeRowOf(fee({ id: "4", paidBy: "college", status: "created", paidAt: null })),
    feeRowOf(fee({ id: "5", paidBy: "college" })),
    feeRowOf(fee({ id: "6", paidBy: "self", status: "failed", paidAt: null })),
    feeRowOf(fee({ id: "7", paidBy: null, partyName: "Asha Rao", status: "created", paidAt: null })),
  ];
  const all = feesView(rows, none, page);
  assert.equal(all.total, 7);
  for (const key of ["route", "status"] as const) {
    for (const [value, count] of Object.entries(all.summary.pills[key] ?? {})) {
      const f = parseCandidateFilters({ [key]: value });
      assert.equal(feesView(rows, f, page).rows.length, count, `${key}=${value}`);
    }
  }
  assert.deepEqual(all.summary.pills.route, { full: 2, promo: 2, college: 2 });
  assert.deepEqual(all.summary.pills.status, { pending: 3, completed: 4 });
  // a pill count is read with the other filters applied: college within pending
  const f = parseCandidateFilters({ route: "college", status: "pending" });
  assert.equal(feesView(rows, f, page).total, 1);
  assert.equal(feesView(rows, f, page).summary.pills.status?.completed, 1);
  assert.equal(feesView(rows, parseCandidateFilters({ q: "asha" }), page).total, 1);
});

test("paging: total is the filtered count, rows are one page, money sums are over the filtered set", () => {
  const rows = Array.from({ length: 30 }, (_, i) => feeRowOf(fee({ id: String(i) })));
  const v = feesView(rows, none, { offset: 25, perPage: 25 });
  assert.equal(v.total, 30);
  assert.equal(v.rows.length, 5);
  assert.equal(v.summary.completedMinor, 30 * 118_000);
  assert.equal(v.summary.pendingMinor, 0);
});

test("payout row and view: stipends, pending vs paid, ₹ only", () => {
  const base = { internId: "i", internName: "Ravi", internEmail: "r@x.in", currency: "INR", kind: "stipend", method: "bank", notes: null, scheduledFor: null, createdAt: new Date("2026-11-01"), employerId: "e", companyName: "Acme", projectName: "P" };
  const rows = [
    payoutRowOf({ ...base, id: "1", amountMinor: 500_000, status: "paid", referenceId: "UTR1", paidAt: new Date("2026-11-05") }),
    payoutRowOf({ ...base, id: "2", amountMinor: 3_000, currency: "USD", status: "pending", referenceId: null, paidAt: null }),
    payoutRowOf({ ...base, id: "3", amountMinor: 100, status: "failed", referenceId: null, paidAt: null }),
  ];
  assert.equal(rows[1].amountMinor, 300_000);
  assert.equal(rows[0].referenceId, "UTR1");
  const v = payoutsView(rows, none, page);
  assert.deepEqual(v.summary.pills.status, { pending: 2, completed: 1 });
  assert.equal(v.summary.completedMinor, 500_000);
  assert.equal(payoutsView(rows, parseCandidateFilters({ q: "utr1" }), page).total, 1);
  assert.equal(payoutsView(rows, parseCandidateFilters({ status: "pending" }), page).total, 2);
});

test("bonus row: amount from the live bands by the score before the +1; paid vs to pay", () => {
  const bands = { standard: 150_000, skilled: 200_000, assured: 250_000 };
  const b = (o: Partial<BonusRow>): BonusRow => ({ proposalId: "p", internId: "i", internName: "Ravi", internEmail: null, employerId: null, companyName: "Acme", projectName: null, completedAt: new Date("2026-11-01"), bandId: null, amountMinor: null, payoutId: null, payoutStatus: null, referenceId: null, paidAt: null, ...o });
  const notCreated = bonusRowOf(b({ proposalId: "1" }), 7, bands); // score now 7 = 6 before the +1 = skilled
  assert.equal(notCreated.amountMinor, 200_000);
  assert.equal(notCreated.estimated, true);
  assert.equal(notCreated.status, "pending");
  const paid = bonusRowOf(b({ proposalId: "2", payoutId: "x", payoutStatus: "paid", amountMinor: 250_000, referenceId: "UTR" }), 10, bands);
  assert.equal(paid.amountMinor, 250_000);
  assert.equal(paid.estimated, false);
  assert.equal(paid.status, "completed");
  const unscored = bonusRowOf(b({ proposalId: "3" }), null, bands);
  assert.equal(unscored.amountMinor, 150_000);
  const v = bonusesView([notCreated, paid, unscored], none, page);
  assert.deepEqual(v.summary.pills.status, { pending: 2, completed: 1 });
  assert.equal(v.summary.pendingMinor, 350_000);
});

test("guarantee row: refundable is what was paid incl. the promo discount (50% off = ₹12,499), date = live + 6 months + 7 working days", () => {
  const now = new Date("2026-12-01T06:00:00Z");
  const mk = (id: string, live: string | null, over: Partial<Parameters<typeof guaranteeRefund>[0]> = {}): GuaranteeRefundRow => ({
    internId: id, name: `S ${id}`, email: `${id}@x.in`, paid: { amountMinor: 1_249_900 }, target: null,
    result: guaranteeRefund({ scoreLiveAt: live, paid: { amountMinor: 1_249_900 }, refundedMinor: 0, refundStarted: false, guarantee: "active" as never, guaranteeWhy: null, hired: false, ...over }, now),
  });
  const due = guaranteeRowOf(mk("a", "2026-01-10T06:00:00Z"));
  assert.equal(due.eligibleOn, "2026-07-21");
  assert.equal(due.refundableMinor, 1_249_900);
  assert.equal(due.status, "pending");
  const running = guaranteeRowOf(mk("b", "2026-11-20T06:00:00Z"));
  assert.equal(running.guaranteeStatus, "running");
  assert.equal(running.eligibleOn, "2027-05-31");
  const refunded = guaranteeRowOf(mk("c", "2026-01-10T06:00:00Z", { refundedMinor: 1_249_900 }));
  assert.equal(refunded.status, "completed");
  assert.equal(refunded.refundableMinor, 0);
  const placed = guaranteeRowOf(mk("d", "2026-01-10T06:00:00Z", { hired: true }));
  assert.equal(placed.status, null);
  const v = guaranteeView([due, running, refunded, placed], none, page);
  assert.equal(v.total, 4);
  assert.deepEqual(v.summary.pills.status, { pending: 2, due: 1, completed: 1 });
  assert.equal(guaranteeView([due, running, refunded, placed], parseCandidateFilters({ status: "pending" }), page).rows.length, 2);
  // The dashboard's "Guarantee refunds due now" opens status=due: exactly the due/overdue rows, not the running ones.
  const dueOnly = guaranteeView([due, running, refunded, placed], parseCandidateFilters({ status: "due" }), page);
  assert.deepEqual(dueOnly.rows.map((r) => r.internId), ["a"]);
  assert.equal(v.summary.pendingMinor, 2 * 1_249_900);
});

test("refund rows: refunded is completed, everything still moving or failed is pending", () => {
  const r = (id: string, status: string) => refundRowOf({ id, status, amountMinor: 118_000, reason: null, createdAt: "2026-11-02T00:00:00.000Z", paidAt: null, studentName: `S ${id}`, studentEmail: null, gatewayRefundId: null });
  const rows = [r("1", "refunded"), r("2", "eligible"), r("3", "initiated"), r("4", "failed")];
  const v = refundsView(rows, none, page);
  assert.deepEqual(v.summary.pills.status, { pending: 3, completed: 1 });
  assert.equal(refundsView(rows, parseCandidateFilters({ status: "completed" }), page).rows.length, 1);
});

test("summarizeViews: one count per view and the same pills as each view", () => {
  const fees = [feeRowOf(fee({ id: "1" }))];
  const s = summarizeViews({ fees, payouts: [], bonuses: [], guarantee: [], refunds: [] });
  assert.deepEqual(s.counts, { fees: 1, payouts: 0, bonuses: 0, guarantee: 0, refunds: 0 });
  assert.deepEqual(s.pills.fees, feesView(fees, none, page).summary.pills);
});
