import assert from "node:assert/strict";
import { test } from "node:test";

import type { WalletEntry } from "../../college/balance.ts";
import { bonusCollegeRows, bonusPaymentProblem, collegeBillingSummary, invoiceRows, withdrawalRows } from "./college-billing.ts";
import type { CollegeOrderView } from "./colleges.ts";

const view = (id: string, over: Partial<CollegeOrderView> = {}): CollegeOrderView => ({
  id, collegeId: "c1", collegeName: "JKLU", state: "completed", search: "", createdAt: "2026-11-01T05:00:00.000Z", paidAt: "2026-11-02T05:00:00.000Z",
  invoiceNumber: "021126-7", feePaidMinor: 118_000, pendingMinor: 0, seatsBought: 100, seatsIssued: 0, seatsRedeemed: 40,
  gst: { baseMinor: 100_000, cgstMinor: 9_000, sgstMinor: 9_000, igstMinor: 0, totalMinor: 118_000, mode: "intra" },
  codeAudit: { codeLabel: "College code: JKLU26", issued: 0, redeemed: 0, unredeemed: 0 }, seats: 100, invoiceBatchId: `b-${id}`, ...over,
});

const at = (d: string) => new Date(`${d}T06:00:00Z`);
const entry = (id: string, kind: string, amountMinor: number, day: string, over: Partial<WalletEntry> = {}): WalletEntry => ({
  id, kind, amountMinor, at: at(day), internId: null, internName: null, role: null, bandId: null, completedAt: null, ...over,
});

test("invoice rows: price before GST, the split, rate per seat, total with GST, and View/Download only once paid and numbered", () => {
  const [paid, pending, igst] = invoiceRows([
    view("o1"),
    view("o2", { state: "pending", feePaidMinor: 0, pendingMinor: 59_000, seatsBought: 0, seats: 50, invoiceNumber: null, paidAt: null, gst: { baseMinor: 50_000, cgstMinor: 4_500, sgstMinor: 4_500, igstMinor: 0, totalMinor: 59_000, mode: "intra" } }),
    view("o3", { gst: { baseMinor: 100_000, cgstMinor: 0, sgstMinor: 0, igstMinor: 18_000, totalMinor: 118_000, mode: "inter" } }),
  ]);
  assert.deepEqual([paid.state, paid.priceMinor, paid.gstType, paid.gstMinor, paid.totalMinor, paid.rateMinor, paid.seatsPurchased, paid.seatsUsed], ["paid", 100_000, "CGST + SGST", 18_000, 118_000, 1_000, 100, 40]);
  assert.equal(paid.docHref, "/api/admin/finance/document?kind=invoice&id=b-o1&party=college");
  assert.equal(paid.date, "2026-11-02T05:00:00.000Z");
  assert.deepEqual([pending.state, pending.totalMinor, pending.seatsPurchased, pending.docHref, pending.rateMinor], ["pending", 59_000, 50, null, 1_000]);
  assert.equal(igst.gstType, "IGST");
  assert.equal(paid.priceMinor + paid.gstMinor, paid.totalMinor);
});

test("summary: paid and pending apart, seats only from paid orders, candidates split", () => {
  const rows = invoiceRows([view("o1"), view("o2", { state: "pending", feePaidMinor: 0, pendingMinor: 59_000, seats: 50 }), view("o3", { state: "other", feePaidMinor: 0 })]);
  assert.deepEqual(collegeBillingSummary({ colleges: 4, invoices: rows, candidates: 900, collegeCandidates: 520 }), { colleges: 4, paidMinor: 118_000, pendingMinor: 59_000, seatsPurchased: 100, candidates: 900, collegeCandidates: 520 });
});

test("bonus: eligible = wallet balance after payouts and rollovers; candidates grouped with each completion; 20+ candidates", () => {
  const entries: WalletEntry[] = [];
  for (let i = 0; i < 24; i++) entries.push(entry(`i${i}`, "incentive", 50_000, "2026-10-01", { internId: `u${i % 22}`, internName: `Student ${i % 22}`, bandId: i % 2 ? "skilled" : "standard", role: `Role ${i}`, completedAt: at(`2026-10-${String(1 + (i % 20)).padStart(2, "0")}`) }));
  entries.push(entry("adj", "adjustment", 10_000, "2026-10-05"));
  entries.push(entry("p1", "payout", -300_000, "2026-11-01", { payoutId: "po1" }));
  entries.push(entry("r1", "rollover", -100_000, "2026-11-10"));
  const [row] = bonusCollegeRows({
    colleges: [{ id: "c1", name: "JKLU" }],
    entries: new Map([["c1", entries]]),
    invoices: invoiceRows([view("o1"), view("o2", { state: "pending", feePaidMinor: 0, pendingMinor: 59_000 })]),
    payouts: [{ id: "po2", collegeId: "c1", amountMinor: 200_000, status: "requested", requestedBy: "tpo", referenceId: null, notes: null, paidAt: null, createdAt: at("2026-12-01") }],
  });
  assert.equal(row.earnedMinor, 24 * 50_000 + 10_000);
  assert.equal(row.eligibleMinor, 24 * 50_000 + 10_000 - 300_000 - 100_000);
  assert.deepEqual([row.paidOutMinor, row.rolledOverMinor, row.paidMinor, row.seats], [300_000, 100_000, 118_000, 100]);
  assert.equal(row.candidates.length, 22);
  assert.equal(row.candidates.reduce((s, c) => s + c.bonusMinor, 0), 24 * 50_000);
  const two = row.candidates.find((c) => c.internId === "u0")!;
  assert.equal(two.completions.length, 2);
  assert.equal(two.bonusMinor, 100_000);
  assert.deepEqual(row.request, { id: "po2", amountMinor: 200_000, requestedAt: at("2026-12-01").toISOString() });
});

test("a college with nothing has zeros and no request", () => {
  const [row] = bonusCollegeRows({ colleges: [{ id: "c9", name: "New" }], entries: new Map(), invoices: [], payouts: [] });
  assert.deepEqual([row.earnedMinor, row.eligibleMinor, row.candidates.length, row.request], [0, 0, 0, null]);
});

test("pay now: above zero, whole paise, at most the eligible bonus (partial allowed)", () => {
  assert.equal(bonusPaymentProblem(1, 100), null);
  assert.equal(bonusPaymentProblem(100, 100), null);
  assert.match(bonusPaymentProblem(101, 100)!, /At most/);
  assert.match(bonusPaymentProblem(0, 100)!, /above zero/);
  assert.match(bonusPaymentProblem(-5, 100)!, /above zero/);
  assert.match(bonusPaymentProblem(1.5, 100)!, /above zero/);
});

test("withdrawals: remaining balance right after each payment, no requested date when Findtern paid unasked, newest first", () => {
  const entries = [
    entry("i1", "incentive", 500_000, "2026-10-01"),
    entry("d1", "payout", -200_000, "2026-11-01", { payoutId: "po1" }),
    entry("d2", "payout", -100_000, "2026-11-20", { payoutId: "po2" }),
  ];
  const rows = withdrawalRows({
    payouts: [
      { id: "po1", collegeId: "c1", amountMinor: 200_000, status: "paid", requestedBy: "tpo", referenceId: "UTR1", notes: null, paidAt: at("2026-11-01"), createdAt: at("2026-10-28") },
      { id: "po2", collegeId: "c1", amountMinor: 100_000, status: "paid", requestedBy: null, referenceId: "UTR2", notes: "Paid by Findtern", paidAt: at("2026-11-20"), createdAt: at("2026-11-20") },
      { id: "po3", collegeId: "c1", amountMinor: 50_000, status: "requested", requestedBy: "tpo", referenceId: null, notes: null, paidAt: null, createdAt: at("2026-12-01") },
    ],
    names: new Map([["c1", "JKLU"]]),
    entries: new Map([["c1", entries]]),
  });
  assert.deepEqual(rows.map((r) => r.id), ["po3", "po2", "po1"]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.po1.remainingMinor, 300_000);
  assert.equal(by.po2.remainingMinor, 200_000);
  assert.equal(by.po3.remainingMinor, null);
  assert.equal(by.po2.requestedAt, null);
  assert.equal(by.po1.requestedAt, at("2026-10-28").toISOString());
});

test("filters: each pill's count is the list it opens; dates are the India day; 20+ rows", async () => {
  const { filterCollegeInvoices, invoiceStatusCounts, NO_INVOICE_FILTER, filterBonusRows, bonusCounts, NO_BONUS_FILTER, filterWithdrawals, withdrawalCounts, NO_WITHDRAWAL_FILTER } = await import("./college-billing.ts");
  const views = Array.from({ length: 24 }, (_, i) =>
    view(`o${i}`, {
      collegeId: i % 3 ? "c1" : "c2",
      state: i % 4 ? "completed" : "pending",
      paidAt: i % 4 ? `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T20:00:00.000Z` : null,
      createdAt: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}T05:00:00.000Z`,
      pendingMinor: i % 4 ? 0 : 59_000,
    }),
  );
  const rows = invoiceRows(views);
  const f = { ...NO_INVOICE_FILTER, college: "c1" };
  const c = invoiceStatusCounts(rows, f);
  assert.equal(c.paid, filterCollegeInvoices(rows, { ...f, status: "paid" }).length);
  assert.equal(c.paid + c.pending, c[""]);
  // o1 was paid 20:00 UTC on 2 Nov, which is 3 Nov in India: the 3 Nov filter keeps it, a "to 2 Nov" filter does not.
  const r1 = rows.find((r) => r.id === "o1")!;
  assert.equal(filterCollegeInvoices([r1], { ...NO_INVOICE_FILTER, from: "2026-11-03", to: "2026-11-03" }).length, 1);
  assert.equal(filterCollegeInvoices([r1], { ...NO_INVOICE_FILTER, to: "2026-11-02" }).length, 0);

  const bonus = bonusCollegeRows({
    colleges: Array.from({ length: 21 }, (_, i) => ({ id: `c${i}`, name: `College ${i}` })),
    entries: new Map(Array.from({ length: 21 }, (_, i) => [`c${i}`, i % 2 ? [entry(`e${i}`, "incentive", 1000, "2026-10-01", { internId: `u${i}` })] : []])),
    invoices: [],
    payouts: [{ id: "p", collegeId: "c1", amountMinor: 500, status: "requested", requestedBy: "t", referenceId: null, notes: null, paidAt: null, createdAt: at("2026-12-01") }],
  });
  const bc = bonusCounts(bonus, NO_BONUS_FILTER);
  assert.deepEqual([bc.request.requested, bc.request.none, bc.balance.due, bc.balance.nil], [1, 20, 10, 11]);
  assert.equal(filterBonusRows(bonus, { ...NO_BONUS_FILTER, balance: "due", request: "requested" }).length, 1);

  const w = withdrawalRows({ payouts: [{ id: "a", collegeId: "c1", amountMinor: 1, status: "paid", requestedBy: null, referenceId: "x", notes: null, paidAt: at("2026-11-01"), createdAt: at("2026-11-01") }, { id: "b", collegeId: "c2", amountMinor: 1, status: "rejected", requestedBy: "t", referenceId: null, notes: null, paidAt: null, createdAt: at("2026-11-02") }], names: new Map(), entries: new Map() });
  const wc = withdrawalCounts(w, NO_WITHDRAWAL_FILTER);
  assert.deepEqual([wc[""], wc.paid, wc.rejected, wc.requested], [2, 1, 1, 0]);
  assert.equal(filterWithdrawals(w, { status: "paid", college: "c2" }).length, 0);
});
