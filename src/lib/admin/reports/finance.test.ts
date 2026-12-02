import assert from "node:assert/strict";
import { test } from "node:test";

import { ledgerTotals, type LedgerRow } from "../revenue.ts";
import { moneyTotalsSplit } from "../receivables-split.ts";
import { gstOf } from "../gst-split.ts";
import { isWaivedOrder, shapeFinance, shapeGst, shapePayouts, type GstRow, type PayGroup } from "./finance.ts";

/** One payment as the database holds it, before grouping. */
type Row = { id: string; kind: "employer" | "intern"; status: string; currency: string; gateway: string; method?: string; amountMinor: number; discountMinor?: number; promo?: boolean; refundedMinor?: number; test?: boolean };

const FIXTURE: Row[] = [
  { id: "e1", kind: "employer", status: "paid", currency: "INR", gateway: "razorpay", amountMinor: 1_000_000 },
  { id: "e2", kind: "employer", status: "paid", currency: "INR", gateway: "razorpay", amountMinor: 500_000, discountMinor: 50_000, promo: true },
  { id: "e3", kind: "employer", status: "paid", currency: "USD", gateway: "razorpay", amountMinor: 20_000 }, // $200 = Rs 20,000
  { id: "e4", kind: "employer", status: "refunded", currency: "INR", gateway: "razorpay", amountMinor: 300_000, refundedMinor: 300_000 },
  { id: "e5", kind: "employer", status: "partially_refunded", currency: "INR", gateway: "razorpay", amountMinor: 400_000, refundedMinor: 100_000 },
  { id: "e6", kind: "employer", status: "paid", currency: "INR", gateway: "free", amountMinor: 0, discountMinor: 250_000, promo: true }, // legacy full-waiver code
  { id: "e7", kind: "employer", status: "paid", currency: "INR", gateway: "promo_full_waiver", method: "promo_full_waiver", amountMinor: 0, discountMinor: 600_000, promo: true }, // the new flag
  { id: "e8", kind: "employer", status: "created", currency: "INR", gateway: "razorpay", amountMinor: 700_000 },
  { id: "e9", kind: "employer", status: "failed", currency: "INR", gateway: "razorpay", amountMinor: 800_000 },
  { id: "e10", kind: "employer", status: "paid", currency: "INR", gateway: "razorpay", amountMinor: 9_900_000, test: true }, // the internal "admin" employer
  { id: "i1", kind: "intern", status: "paid", currency: "INR", gateway: "razorpay", amountMinor: 249_900 },
  { id: "i2", kind: "intern", status: "paid", currency: "INR", gateway: "razorpay", amountMinor: 199_900, discountMinor: 50_000, promo: true },
  { id: "i3", kind: "intern", status: "paid", currency: "INR", gateway: "college_drive", amountMinor: 0 }, // college waiver: not money
  { id: "i4", kind: "intern", status: "paid", currency: "USD", gateway: "razorpay", amountMinor: 3_000 }, // $30
  { id: "i5", kind: "intern", status: "created", currency: "INR", gateway: "razorpay", amountMinor: 249_900 },
];

const isWaived = (r: Row) => isWaivedOrder({ gateway: r.gateway, method: r.method, amountMinor: r.amountMinor, promoCode: r.promo ? "X" : null, discountMinor: r.discountMinor });

/** What the SQL GROUP BY returns: one row per (kind, status, currency, gateway, method, zero, promo). Test employers are filtered in SQL, so they are not here. */
function group(rows: Row[]): PayGroup[] {
  const by = new Map<string, PayGroup>();
  for (const r of rows.filter((x) => !x.test)) {
    const k = [r.kind, r.status, r.currency, r.gateway, r.method ?? "", r.amountMinor === 0, Boolean(r.promo)].join("|");
    const g = by.get(k) ?? { kind: r.kind, status: r.status, currency: r.currency, gateway: r.gateway, method: r.method ?? "", zero: r.amountMinor === 0, promo: Boolean(r.promo), count: 0, amountMinor: 0, discountMinor: 0 };
    g.count += 1;
    g.amountMinor += r.amountMinor;
    g.discountMinor += r.discountMinor ?? 0;
    by.set(k, g);
  }
  return [...by.values()];
}

const toLedger = (r: Row): LedgerRow => ({ id: r.id, status: r.status, amountMinor: r.amountMinor, currency: r.currency, discountMinor: r.discountMinor ?? 0, refundedMinor: r.refundedMinor ?? 0 });

test("isWaivedOrder: the new flag, the legacy free code and a zero-amount coded order are waived; a real ₹0 free order is not; a paid order is not", () => {
  assert.equal(isWaivedOrder({ gateway: "promo_full_waiver", amountMinor: 0 }), true);
  assert.equal(isWaivedOrder({ gateway: "razorpay", method: "promo_full_waiver", amountMinor: 0 }), true);
  assert.equal(isWaivedOrder({ gateway: "free", amountMinor: 0, promoCode: "FREE100", discountMinor: 5000 }), true);
  assert.equal(isWaivedOrder({ gateway: "razorpay", amountMinor: 0, promoCode: "FULL" }), true);
  assert.equal(isWaivedOrder({ gateway: "free", amountMinor: 0 }), true);
  assert.equal(isWaivedOrder({ gateway: "razorpay", amountMinor: 0 }), false);
  assert.equal(isWaivedOrder({ gateway: "razorpay", amountMinor: 1000, promoCode: "TEN", discountMinor: 100 }), false);
  assert.equal(isWaivedOrder({ gateway: "razorpay", amountMinor: 100 }), false);
});

test("isWaivedOrder works whether or not the flag exists: only a string compare, no throw on missing fields", () => {
  assert.equal(isWaivedOrder({}), false);
  assert.equal(isWaivedOrder({ gateway: null, method: null, amountMinor: null }), false);
  assert.equal(isWaivedOrder({ gateway: " PROMO_FULL_WAIVER ", amountMinor: 0 }), true);
});

test("collected, discount and refunds equal the existing ledgerTotals over the same rows (employer side), per currency", () => {
  const employerRows = FIXTURE.filter((r) => r.kind === "employer");
  const ledger = ledgerTotals(employerRows.map(toLedger), new Set(employerRows.filter((r) => r.test).map((r) => r.id)));
  const f = shapeFinance(group(employerRows), { refunded: { inr: 400_000, usd: 0 } });
  // value reconciles exactly; the count excludes waived rows, which ledgerTotals counts (they are paid rows of value 0)
  assert.deepEqual(f.employer.collected.money, ledger.collected);
  assert.equal(f.employer.collected.count + f.waived.employer, ledger.collectedCount);
  assert.deepEqual(f.discount.employer, ledger.discount);
  assert.deepEqual(f.refunded, ledger.refunded);
  assert.deepEqual(f.employer.notCollected.money, ledger.notCollected);
  assert.equal(f.employer.notCollected.count, ledger.notCollectedCount);
  // Dollars stay dollars: the $200 order is not ₹20,000 inside the rupee figure.
  assert.deepEqual(f.collected, { inr: 2_200_000, usd: 20_000 });
});

test("the whole-tab collected equals employer ledger + intern ledger (activation fees, drive waivers out), per currency", () => {
  const employer = ledgerTotals(FIXTURE.filter((r) => r.kind === "employer").map(toLedger), new Set(["e10"]));
  // Intern fees: status paid, not a college-drive waiver (receivables-load paidReceipts)
  const internPaid = FIXTURE.filter((r) => r.kind === "intern" && r.status === "paid" && r.gateway !== "college_drive").map(toLedger);
  const intern = ledgerTotals(internPaid);
  const f = shapeFinance(group(FIXTURE), { refunded: { inr: 0, usd: 0 } });
  assert.deepEqual(f.collected, { inr: employer.collected.inr + intern.collected.inr, usd: employer.collected.usd + intern.collected.usd });
  assert.deepEqual(f.intern.collected.money, intern.collected);

  // Money in/out "Received" is the same rows as receivable rows with status "received": reuse its own totals function.
  const asReceived = FIXTURE.filter((r) => !r.test && ["paid", "refunded", "partially_refunded"].includes(r.status) && !(r.kind === "intern" && r.gateway === "college_drive") && (r.kind === "employer" || r.status === "paid")).map((r) => ({ status: "received" as const, source: "company" as const, amountMinor: r.amountMinor, currency: r.currency }));
  assert.deepEqual(f.collected, moneyTotalsSplit(asReceived, []).received);
});

test("waived is its own figure and never in collected", () => {
  const f = shapeFinance(group(FIXTURE), { refunded: { inr: 0, usd: 0 } });
  assert.equal(f.waived.count, 2); // e6 (legacy free) + e7 (promo_full_waiver); i3 is a college waiver, shown apart
  assert.equal(f.waived.employer, 2);
  assert.deepEqual(f.waived.list, { inr: 250_000 + 600_000, usd: 0 }); // what they would have cost: amount 0 + discount
  assert.equal(f.waived.collegeDrive, 1);
  const withoutWaived = shapeFinance(group(FIXTURE.filter((r) => !isWaived(r))), { refunded: { inr: 0, usd: 0 } });
  assert.deepEqual(f.collected, withoutWaived.collected);
});

test("waived list value is null when a waived order recorded no discount (count only)", () => {
  const f = shapeFinance(group([{ id: "x", kind: "employer", status: "paid", currency: "INR", gateway: "promo_full_waiver", amountMinor: 0, promo: true }]), { refunded: { inr: 0, usd: 0 } });
  assert.equal(f.waived.count, 1);
  assert.equal(f.waived.list, null);
});

test("by currency: INR count and value, USD count and dollar value, never converted; waivers and unpaid are not transactions", () => {
  const f = shapeFinance(group(FIXTURE), { refunded: { inr: 0, usd: 0 } });
  // INR paid/settled money rows: e1 e2 e4 e5 (employer) + i1 i2 (intern); waived e6 e7 and drive i3 are not transactions
  assert.equal(f.currency.INR.count, 6);
  assert.equal(f.currency.INR.minor, 1_000_000 + 500_000 + 300_000 + 400_000 + 249_900 + 199_900);
  assert.equal(f.currency.USD.count, 2);
  assert.equal(f.currency.USD.minor, 20_000 + 3_000);
  assert.deepEqual(f.collected, { inr: f.currency.INR.minor, usd: f.currency.USD.minor });
});

test("order status split: paid, refunded, partly refunded, unpaid, failed", () => {
  const f = shapeFinance(group(FIXTURE), { refunded: { inr: 0, usd: 0 } });
  const s = f.employer.byStatus;
  assert.equal(s.paid.count, 5); // e1 e2 e3 + the two waived (still paid rows)
  assert.equal(s.refunded.count, 1);
  assert.equal(s.partially_refunded.count, 1);
  assert.equal(s.unpaid.count, 1);
  assert.equal(s.failed.count, 1);
  assert.deepEqual(s.failed.money, { inr: 800_000, usd: 0 });
  assert.equal(f.employer.orders.count, 9); // every non-test employer row
});

test("GST collected splits by each row's own buyer: Rajasthan CGST+SGST, other states IGST, dollars an export, college seats included", () => {
  const rows: GstRow[] = [
    { amountMinor: 118_000, currency: "INR", buyer: { state: "Rajasthan" } }, // employer in Jaipur
    { amountMinor: 118_000, currency: "INR", buyer: { gstin: "29AAAAA0000A1Z5" } }, // employer in Karnataka
    { amountMinor: 249_900, currency: "INR", buyer: { state: "Maharashtra", pincode: "400001" } }, // intern in Mumbai
    { amountMinor: 249_900, currency: "INR", buyer: { pincode: "302001" } }, // intern in Jaipur by PIN
    { amountMinor: 2_400_000, currency: "INR", buyer: { gstin: "08AAAAA0000A1Z5" } }, // college seats, Rajasthan
    { amountMinor: 20_000, currency: "USD", buyer: { state: "Rajasthan" } }, // export
  ];
  const g = shapeGst(rows);
  const expected = rows.map((r) => gstOf(r.amountMinor, r.currency, r.buyer));
  const inrOnly = expected.filter((e) => e.mode !== "export");
  assert.equal(g.totals.cgstMinor, inrOnly.reduce((s, e) => s + e.cgstMinor, 0));
  assert.equal(g.totals.sgstMinor, inrOnly.reduce((s, e) => s + e.sgstMinor, 0));
  assert.equal(g.totals.igstMinor, inrOnly.reduce((s, e) => s + e.igstMinor, 0));
  // The parts add up to the GST in the rupee amounts, and a hardcoded 18% over the lot would not see the split.
  assert.equal(g.totals.cgstMinor + g.totals.sgstMinor + g.totals.igstMinor, g.totals.totalMinor);
  assert.ok(g.totals.cgstMinor > 0 && g.totals.sgstMinor > 0 && g.totals.igstMinor > 0);
  assert.equal(g.exportCount, 1);
  assert.equal(g.rupeeCount, 5);
  const inrTotal = rows.filter((r) => r.currency === "INR").reduce((s, r) => s + r.amountMinor, 0);
  assert.ok(Math.abs(g.totals.totalMinor - (inrTotal - Math.round(inrTotal / 1.18))) <= rows.length, "within a paisa per row of 18% inclusive");
  // College seats at 24,00,000 (Rajasthan) are in: their CGST+SGST is in the totals.
  assert.ok(g.totals.cgstMinor >= gstOf(2_400_000, "INR", { gstin: "08AAAAA0000A1Z5" }).cgstMinor);
  assert.deepEqual(shapeGst([]).totals, { cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: 0 });
});

test("nothing in, zeros out", () => {
  const f = shapeFinance([], { refunded: { inr: 0, usd: 0 } });
  assert.deepEqual(f.collected, { inr: 0, usd: 0 });
  assert.equal(f.currency.USD.count, 0);
  assert.deepEqual(f.waived.list, { inr: 0, usd: 0 });
  assert.deepEqual(f.netCollected, { inr: 0, usd: 0 });
});

test("payouts: stipends and completion bonuses by status, each currency apart, reconciling with the Payouts totals (paid + pending)", () => {
  const p = shapePayouts([
    { kind: "stipend", status: "paid", currency: "INR", count: 3, amountMinor: 3_000_000 },
    { kind: "stipend", status: "paid", currency: "USD", count: 1, amountMinor: 40_000 },
    { kind: "stipend", status: "pending", currency: "INR", count: 2, amountMinor: 1_600_000 },
    { kind: "stipend", status: "failed", currency: "INR", count: 1, amountMinor: 800_000 },
    { kind: "completion_bonus", status: "paid", currency: "INR", count: 1, amountMinor: 100_000 },
    { kind: "payroll", status: "paid", currency: "INR", count: 2, amountMinor: 700_000 },
  ]);
  assert.deepEqual(p.stipend.paid, { count: 4, money: { inr: 3_000_000, usd: 40_000 } });
  assert.deepEqual(p.stipend.pending, { count: 2, money: { inr: 1_600_000, usd: 0 } });
  assert.deepEqual(p.stipend.failed, { count: 1, money: { inr: 800_000, usd: 0 } });
  assert.deepEqual(p.completionBonus.paid, { count: 1, money: { inr: 100_000, usd: 0 } });
  assert.deepEqual(p.payroll.paid, { count: 2, money: { inr: 700_000, usd: 0 } }, "payroll salary is its own line, never a stipend");
  // loadPayoutTotals: paid = status paid (all kinds), pending = status pending (all kinds)
  assert.deepEqual(p.paidOut, { inr: 3_800_000, usd: 40_000 });
  assert.deepEqual(p.pending, { inr: 1_600_000, usd: 0 });
});
