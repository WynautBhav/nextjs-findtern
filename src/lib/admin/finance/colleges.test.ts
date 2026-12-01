import assert from "node:assert/strict";
import { test } from "node:test";

import type { WalletEntry } from "../../college/balance.ts";
import type { CollegeBatchInput, CollegeOrderInput } from "../college-orders.ts";
import type { CollegePayoutRow } from "../college-payouts.ts";
import { financeHref } from "./contract.ts";
import { bonusRows, collegeOrderViews, collegeVoucher, filterRows, pillCounts, requestRows, withdrawalNotice } from "./colleges.ts";

const D = (s: string) => new Date(`${s}T10:00:00Z`);
const jklu = { name: "JKLU", gstin: "08ABCDE1234F1Z5", city: "Jaipur", state: "Rajasthan", tpoEmail: "t@jklu.test" };
const delhi = { name: "DU Hub", gstin: "07ABCDE1234F1Z5", city: "Delhi", state: "Delhi", tpoEmail: "t@du.test" };
const colleges = new Map([["c1", jklu], ["c2", delhi]]);

const order = (over: Partial<CollegeOrderInput["order"]> = {}): CollegeOrderInput["order"] => ({
  id: "o1", collegeId: "c1", slots: 10, amountMinor: 1_000_000, creditMinor: 0, status: "paid", issuedCount: 6, redeemedCount: 4,
  paidAt: D("2026-11-02"), gatewayRef: null, createdAt: D("2026-11-01"), ...over,
});
const batch = (over: Partial<CollegeBatchInput> = {}): CollegeBatchInput => ({
  id: "b1", collegeId: "c1", seats: 10, amountMinor: 1_000_000, status: "paid", method: "bank", referenceId: "R1", invoiceNumber: "021126-1",
  paidAt: D("2026-11-02"), driveOrderId: "o1", createdAt: D("2026-11-01"), ...over,
});

test("seat orders: fee, seats, issued/redeemed and the GST split by the college's state", () => {
  const views = collegeOrderViews({
    batches: [batch(), batch({ id: "b2", collegeId: "c2", driveOrderId: "o2", amountMinor: 500_000, seats: 5, status: "pending", paidAt: null, invoiceNumber: null, createdAt: D("2026-11-05") })],
    orders: [order(), order({ id: "o2", collegeId: "c2", slots: 5, amountMinor: 500_000, status: "pending", issuedCount: 0, redeemedCount: 0, paidAt: null })],
    colleges,
    codes: new Map([["c1", { code: "JKLU25" }]]),
  });
  assert.equal(views.length, 2);
  const [pending, paid] = views; // newest first
  assert.equal(paid.collegeName, "JKLU");
  assert.deepEqual([paid.feePaidMinor, paid.pendingMinor, paid.seatsBought, paid.seatsIssued, paid.seatsRedeemed], [1_000_000, 0, 10, 6, 4]);
  assert.equal(paid.gst.mode, "intra"); // Rajasthan: CGST + SGST
  assert.equal(paid.gst.cgstMinor + paid.gst.sgstMinor + paid.gst.igstMinor, 152_542);
  assert.equal(paid.codeAudit.codeLabel, "College code: JKLU25");
  assert.equal(paid.codeAudit.unredeemed, 2);
  assert.deepEqual([pending.feePaidMinor, pending.pendingMinor, pending.seatsBought, pending.state], [0, 500_000, 0, "pending"]);
  assert.equal(pending.gst.mode, "inter"); // Delhi: IGST
  assert.ok(pending.gst.igstMinor > 0 && pending.gst.cgstMinor === 0);
  assert.equal(pending.codeAudit.codeLabel, null);
});

const inc = (id: string, intern: string, at: string, amountMinor: number): WalletEntry =>
  ({ id, kind: "incentive", amountMinor, at: D(at), internId: intern, internName: intern.toUpperCase(), role: "Dev", bandId: "skilled", completedAt: D(at) });
const out = (id: string, kind: "payout" | "rollover", at: string, amountMinor: number): WalletEntry =>
  ({ id, kind, amountMinor: -amountMinor, at: D(at), internId: null, internName: null, role: null, bandId: null, completedAt: null });

const wallet: WalletEntry[] = [inc("e1", "asha", "2026-09-01", 100_000), inc("e2", "ravi", "2026-10-01", 150_000), inc("e3", "mira", "2026-11-01", 200_000), out("p1", "payout", "2026-10-15", 120_000)];

test("bonus ledger: oldest bonuses are used first, totals match the college balance", () => {
  const { rows, totals } = bonusRows([{ collegeId: "c1", collegeName: "JKLU", entries: wallet, owesFindternMinor: 50_000 }]);
  assert.deepEqual(rows.map((r) => [r.internName, r.status, r.state]), [
    ["MIRA", "In balance", "pending"],
    ["RAVI", "Partly paid out", "pending"],
    ["ASHA", "Paid out or rolled over", "completed"],
  ]);
  assert.deepEqual(totals[0], { collegeId: "c1", collegeName: "JKLU", earnedMinor: 450_000, withdrawnMinor: 120_000, rolledOverMinor: 0, balanceMinor: 330_000, owesFindternMinor: 50_000, netMinor: 280_000 });
});

test("requests: withdrawals and rollovers with per-intern lines that sum to the amount", () => {
  const payouts: CollegePayoutRow[] = [
    { id: "w1", collegeId: "c1", collegeName: "JKLU", amountMinor: 120_000, status: "paid", referenceId: "UTR1", notes: null, paidAt: D("2026-10-15"), createdAt: D("2026-10-14") },
    { id: "w2", collegeId: "c1", collegeName: "JKLU", amountMinor: 200_000, status: "requested", referenceId: null, notes: null, paidAt: null, createdAt: D("2026-11-10") },
    { id: "w3", collegeId: "c1", collegeName: "JKLU", amountMinor: 1_000, status: "rejected", referenceId: null, notes: "no", paidAt: null, createdAt: D("2026-11-11") },
  ];
  const all = [...wallet, out("r1", "rollover", "2026-11-20", 50_000)];
  const rows = requestRows({ payouts, entries: new Map([["c1", all]]) });
  assert.equal(rows.length, 4);
  for (const r of rows) assert.equal(r.lines.reduce((s, l) => s + l.allocatedMinor, 0), r.amountMinor, r.id);
  const w1 = rows.find((r) => r.id === "w1")!;
  assert.deepEqual(w1.lines.map((l) => l.name), ["ASHA", "RAVI"]);
  const w2 = rows.find((r) => r.id === "w2")!;
  assert.deepEqual([w2.kind, w2.state], ["withdrawal", "pending"]);
  assert.equal(rows.find((r) => r.id === "r1")!.kind, "rollover");
  assert.equal(rows.find((r) => r.id === "w3")!.state, "other");
});

test("pill counts equal the length of the list each pill opens", () => {
  const payouts: CollegePayoutRow[] = ["requested", "paid", "paid", "rejected"].map((status, i) => ({ id: `w${i}`, collegeId: i < 3 ? "c1" : "c2", collegeName: i < 3 ? "JKLU" : "DU Hub", amountMinor: 100, status, referenceId: null, notes: null, paidAt: null, createdAt: D("2026-11-10") }));
  const rows = requestRows({ payouts, entries: new Map() });
  for (const f of [{}, { college: "c1" }, { q: "du" }]) {
    const c = pillCounts(rows, f);
    assert.equal(c.all, filterRows(rows, f).length);
    assert.equal(c.pending, filterRows(rows, { ...f, status: "pending" }).length);
    assert.equal(c.completed, filterRows(rows, { ...f, status: "completed" }).length);
  }
  assert.deepEqual(pillCounts(rows, {}), { all: 4, pending: 1, completed: 2 });
});

test("withdrawal notice: idempotent key, breakdown in data, link to the requests list", () => {
  const rows = requestRows({ payouts: [{ id: "w2", collegeId: "c1", collegeName: "JKLU", amountMinor: 200_000, status: "requested", referenceId: null, notes: null, paidAt: null, createdAt: D("2026-11-10") }], entries: new Map([["c1", wallet]]) });
  const n = withdrawalNotice(rows[0]);
  assert.equal(n.dedupeKey, "college-withdrawal:w2");
  assert.equal(n.data.link, financeHref("colleges", { view: "requests" }));
  assert.match(n.message, /JKLU/);
  const lines = n.data.lines as { internName: string; bonusMinor: number; completedAt: string }[];
  assert.ok(lines.length > 0 && lines.every((l) => l.internName && l.bonusMinor > 0 && l.completedAt));
  assert.equal(withdrawalNotice(rows[0]).dedupeKey, n.dedupeKey);
});

test("voucher input: bank account is masked, lines and amount carried", () => {
  const [r] = requestRows({ payouts: [{ id: "w1", collegeId: "c1", collegeName: "JKLU", amountMinor: 120_000, status: "paid", referenceId: "UTR1", notes: null, paidAt: D("2026-10-15"), createdAt: D("2026-10-14") }], entries: new Map([["c1", wallet]]) });
  const v = collegeVoucher(r, { ...jklu, bankAccountName: "JKLU Trust", bankName: "HDFC", bankAccountNumber: "123456789012", bankIfsc: "HDFC0001234" });
  assert.equal(v.payoutId, "w1");
  assert.equal(v.bank.accountLast4, "9012");
  assert.ok(!JSON.stringify(v).includes("123456789012"));
  assert.equal(v.amountMinor, 120_000);
  assert.equal(v.lines.length, 2);
});
