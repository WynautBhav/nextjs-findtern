import assert from "node:assert/strict";
import { test } from "node:test";

import { revenueMinorOf, isReceipt } from "./admin/revenue.ts";
import { frozenGst, manualInvoiceDraft, manualInvoiceHtml, manualInvoiceView, proRataMinor, MANUAL_INVOICE_TYPES, type ManualInvoiceInput } from "./manual-invoice.ts";
import { isSettledStatus } from "./refund-accounting.ts";
import { SEAT_PRICE_MINOR } from "./college/money.ts";
import { MAX_INVOICE_TOTAL_MINOR } from "./payroll-invoice.ts";

const NOW = new Date("2026-12-01T06:00:00Z");
const base = { currency: "INR" as const, dueOn: "2026-12-15" };
const ok = (input: ManualInvoiceInput) => {
  const r = manualInvoiceDraft(input, NOW);
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.draft;
};
const bad = (input: ManualInvoiceInput, re: RegExp) => {
  const r = manualInvoiceDraft(input, NOW);
  assert.ok(!r.ok, "expected a refusal");
  assert.match(r.ok ? "" : r.error, re);
};

test("custom hiring fee: N candidates at the overridden fee, one line", () => {
  const d = ok({ ...base, type: "custom_hiring_fee", candidates: 3, perHireMinor: 400_000 });
  assert.equal(d.totalMinor, 1_200_000);
  assert.equal(d.lines.length, 1);
  assert.deepEqual([d.lines[0].quantity, d.lines[0].unitMinor, d.lines[0].amountMinor, d.lines[0].sac], [3, 400_000, 1_200_000, "998519"]);
});

test("bulk package: the package price is the line, the hire count is in its detail", () => {
  const d = ok({ ...base, type: "bulk_package", hires: 10, priceMinor: 3_500_000 });
  assert.equal(d.totalMinor, 3_500_000);
  assert.match(d.lines[0].description + (d.lines[0].detail ?? ""), /10/);
});

test("instalment: percent of the total, part k of N; parts may not add up past the total", () => {
  const first = ok({ ...base, type: "instalment", description: "Hiring fee, Asha R.", totalMinor: 1_000_000, partNo: 1, parts: 2, percent: 50 });
  assert.equal(first.totalMinor, 500_000);
  assert.match(first.lines[0].description, /instalment 1 of 2/i);
  assert.deepEqual(first.instalment, { partNo: 1, parts: 2, totalMinor: 1_000_000, description: "Hiring fee, Asha R." });
  const second = ok({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 2, parts: 2, percent: 50, invoicedMinor: 500_000 });
  assert.equal(second.totalMinor, 500_000);
  bad({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 2, parts: 2, percent: 60, invoicedMinor: 500_000 }, /more than the total|add up/i);
  bad({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 1, parts: 2, percent: 100.5 }, /percent/i);
  bad({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 3, parts: 2, percent: 10 }, /part/i);
  bad({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 1, parts: 2 }, /percent or an amount/i);
  bad({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 1, parts: 2, percent: 50, amountMinor: 5 }, /percent or an amount/i);
});

test("instalment by amount; thirds round on the paisa and never exceed the total", () => {
  assert.equal(ok({ ...base, type: "instalment", description: "x", totalMinor: 1_000_000, partNo: 1, parts: 3, amountMinor: 250_000 }).totalMinor, 250_000);
  assert.equal(ok({ ...base, type: "instalment", description: "x", totalMinor: 100_000, partNo: 1, parts: 3, percent: 33.33 }).totalMinor, 33_330);
});

test("monthly consolidated: several lines add to one total", () => {
  const d = ok({
    ...base,
    type: "monthly_consolidated",
    lines: [
      { description: "A. R. - Designer, Nov", quantity: 1, unitMinor: 1_500_000 },
      { description: "B. K. - Developer, Nov", quantity: 2, unitMinor: 700_000, sac: "998519" },
    ],
  });
  assert.equal(d.totalMinor, 2_900_000);
  assert.equal(d.lines.length, 2);
  bad({ ...base, type: "monthly_consolidated", lines: [{ description: "only one", quantity: 1, unitMinor: 100 }] }, /two|several|at least/i);
});

test("pro-rata: days x annual price / 365, rounded to the paisa", () => {
  assert.equal(proRataMinor(3_650_000, 100), 1_000_000);
  assert.equal(proRataMinor(3_650_000, 365), 3_650_000);
  assert.equal(proRataMinor(1_000_000, 1), 2740); // 2739.7
  const d = ok({ ...base, type: "pro_subscription", annualPriceMinor: 3_650_000, days: 100 });
  assert.equal(d.totalMinor, 1_000_000);
  assert.equal(d.extensionDays, 100);
  bad({ ...base, type: "pro_subscription", annualPriceMinor: 3_650_000, days: 0 }, /days/i);
  bad({ ...base, type: "pro_subscription", annualPriceMinor: 3_650_000, days: 1096 }, /days/i);
  bad({ ...base, type: "pro_subscription", annualPriceMinor: 0, days: 30 }, /price/i);
});

test("college seats: INR only, seat count limited, default price is the standard seat price", () => {
  const d = ok({ currency: "INR", dueOn: "2026-12-15", type: "college_seats", seats: 100 });
  assert.equal(d.totalMinor, 100 * SEAT_PRICE_MINOR);
  assert.equal(d.seats, 100);
  assert.equal(ok({ currency: "INR", dueOn: "2026-12-15", type: "college_seats", seats: 10, unitMinor: 70_000 }).totalMinor, 700_000);
  bad({ currency: "USD", dueOn: "2026-12-15", type: "college_seats", seats: 10 }, /rupee|INR/i);
  bad({ currency: "INR", dueOn: "2026-12-15", type: "college_seats", seats: 5001 }, /5000|seats/i);
  bad({ currency: "INR", dueOn: "2026-12-15", type: "college_seats", seats: 0 }, /seats/i);
});

test("college bonus set-off: a negative credit line, the total is net of it, the credit must leave something to pay", () => {
  const d = ok({ currency: "INR", dueOn: "2026-12-15", type: "college_bonus_setoff", seats: 10, creditMinor: 100_000 });
  assert.equal(d.lines.reduce((s, l) => s + l.amountMinor, 0), 10 * SEAT_PRICE_MINOR);
  assert.equal(d.creditMinor, 100_000);
  assert.equal(d.totalMinor, 10 * SEAT_PRICE_MINOR - 100_000);
  bad({ currency: "INR", dueOn: "2026-12-15", type: "college_bonus_setoff", seats: 1, creditMinor: SEAT_PRICE_MINOR }, /credit/i);
  bad({ currency: "INR", dueOn: "2026-12-15", type: "college_bonus_setoff", seats: 1, creditMinor: 0 }, /credit/i);
});

test("offline payment: reference and a received day that is not in the future", () => {
  const d = ok({ currency: "USD", type: "offline_payment", lines: [{ description: "Hiring fee (wire)", quantity: 1, unitMinor: 500_000 }], reference: "SWIFT-8841", receivedOn: "2026-11-28" });
  assert.equal(d.totalMinor, 500_000);
  assert.deepEqual(d.offline, { reference: "SWIFT-8841", receivedOn: "2026-11-28" });
  const line = [{ description: "x", quantity: 1, unitMinor: 100 }];
  bad({ currency: "USD", type: "offline_payment", lines: line, reference: "ab", receivedOn: "2026-11-28" }, /reference/i);
  bad({ currency: "USD", type: "offline_payment", lines: line, reference: "SWIFT-1", receivedOn: "2026-12-05" }, /received|future/i);
  bad({ currency: "USD", type: "offline_payment", lines: line, reference: "SWIFT-1", receivedOn: "2026-02-30" }, /received|real/i);
});

test("caps and shape: line count, quantity, whole paise, total ceiling, due date", () => {
  const line = { description: "x", quantity: 1, unitMinor: 100 };
  bad({ ...base, type: "monthly_consolidated", lines: Array.from({ length: 51 }, () => line) }, /lines/i);
  bad({ ...base, type: "monthly_consolidated", lines: [line, { ...line, quantity: 0 }] }, /quantity/i);
  bad({ ...base, type: "monthly_consolidated", lines: [line, { ...line, unitMinor: 10.5 }] }, /whole/i);
  bad({ ...base, type: "monthly_consolidated", lines: [line, { ...line, unitMinor: -1 }] }, /whole|amount/i);
  bad({ ...base, type: "monthly_consolidated", lines: [line, { ...line, description: "  " }] }, /description/i);
  bad({ ...base, type: "monthly_consolidated", lines: [line, { ...line, sac: "12" }] }, /SAC/i);
  bad({ ...base, type: "monthly_consolidated", lines: [{ ...line, quantity: 2, unitMinor: MAX_INVOICE_TOTAL_MINOR / 2 }, { ...line, unitMinor: 1 }] }, /too large/i);
  bad({ ...base, type: "custom_hiring_fee", candidates: 1, perHireMinor: 0 }, /above zero|price|fee/i);
  bad({ ...base, dueOn: "2026-13-01", type: "custom_hiring_fee", candidates: 1, perHireMinor: 100 }, /due/i);
  bad({ ...base, type: "custom_hiring_fee", candidates: 1.5, perHireMinor: 100 }, /candidates/i);
});

test("payroll invoices keep their own flow; every type has a label", () => {
  bad({ ...base, type: "payroll" } as unknown as ManualInvoiceInput, /payroll/i);
  assert.equal(MANUAL_INVOICE_TYPES.length, 9);
});

test("GST is on the total, 18% inclusive, by the buyer's place: Rajasthan CGST+SGST, other state IGST, USD export", () => {
  const raj = frozenGst(1_180_000, "INR", { gstin: "08AAGCF2512F1Z0", state: "Rajasthan" });
  assert.deepEqual([raj.mode, raj.baseMinor, raj.cgstMinor, raj.sgstMinor, raj.igstMinor], ["intra", 1_000_000, 90_000, 90_000, 0]);
  const kar = frozenGst(1_180_000, "INR", { state: "Karnataka" });
  assert.deepEqual([kar.mode, kar.igstMinor], ["inter", 180_000]);
  const usd = frozenGst(1_180_000, "USD", { state: "Rajasthan" });
  assert.deepEqual([usd.mode, usd.cgstMinor + usd.sgstMinor + usd.igstMinor], ["export", 0]);
});

const seller = { name: "Findtern Private Limited", address: "Jaipur", gstin: "08AAGCF2512F1Z0", email: "admin@findtern.in" };
const buyer = { name: "Acme <Labs>", state: "Karnataka", country: "India" };

test("html: lines, GST by place, escaped text, 'Awaiting payment' until paid", () => {
  const d = ok({ ...base, type: "monthly_consolidated", lines: [{ description: "<script>alert(1)</script> Nov", quantity: 1, unitMinor: 118_000, sac: "998519" }, { description: "B", quantity: 1, unitMinor: 118_000, sac: "999293" }] });
  const html = manualInvoiceHtml({ invoiceNo: "011226-01", issuedOn: NOW, currency: "INR", lines: d.lines, creditMinor: 0, totalMinor: d.totalMinor, buyer, seller, wireReference: null });
  assert.match(html, /IGST 18%/);
  assert.match(html, /Awaiting payment/);
  assert.match(html, /SAC 999293/);
  assert.match(html, /SAC 998519/);
  assert.ok(!html.includes("<script>alert"));
  assert.match(html, /Acme &lt;Labs&gt;/);
  const paid = manualInvoiceHtml({ invoiceNo: "011226-01", issuedOn: NOW, currency: "INR", lines: d.lines, creditMinor: 0, totalMinor: d.totalMinor, buyer, seller, wireReference: "UTR123" });
  assert.match(paid, /UTR123/);
});

test("html: a USD invoice is an export with no GST; a set-off prints the credit and the net total", () => {
  const usd = ok({ currency: "USD", dueOn: "2026-12-15", type: "bulk_package", hires: 5, priceMinor: 250_000 });
  const h = manualInvoiceHtml({ invoiceNo: "011226-02", issuedOn: NOW, currency: "USD", lines: usd.lines, creditMinor: 0, totalMinor: usd.totalMinor, buyer: { name: "Globex", country: "United States" }, seller, wireReference: null });
  assert.match(h, /Export of services/);
  assert.ok(!/CGST|IGST 18%/.test(h));
  const so = ok({ currency: "INR", dueOn: "2026-12-15", type: "college_bonus_setoff", seats: 10, creditMinor: 100_000 });
  const hs = manualInvoiceHtml({ invoiceNo: "011226-03", issuedOn: NOW, currency: "INR", lines: so.lines, creditMinor: so.creditMinor, creditLabel: "Bonus credit set off", totalMinor: so.totalMinor, buyer: { name: "JKLU", gstin: "08AAAAA0000A1Z5", state: "Rajasthan" }, seller, wireReference: null });
  assert.match(hs, /Bonus credit set off/);
  assert.match(hs, /CGST 9%/);
});

test("manualInvoiceView reads a stored invoice back (frozen buyer wins over the live profile)", () => {
  const raw = {
    kind: "manual_invoice",
    invoiceType: "custom_hiring_fee",
    lines: [{ description: "Hiring fee", detail: "3 x INR 4,000", sac: "998519", quantity: 3, unitMinor: 400_000, amountMinor: 1_200_000 }],
    creditMinor: 0,
    dueOn: "2026-12-15",
    wireReference: "UTR9",
    issuedAt: "2026-12-01T06:00:00.000Z",
    invoiceBuyer: { name: "Frozen Co", state: "Rajasthan", gstin: "08AAGCF2512F1Z0" },
  };
  const v = manualInvoiceView({ invoiceNumber: "011226-04", status: "paid", createdAt: NOW, paidAt: NOW, amountMinor: 1_200_000, currency: "INR", raw }, { seller, liveBuyer: { companyName: "Live Co" } });
  assert.ok(v);
  assert.equal(v!.buyer.name, "Frozen Co");
  assert.equal(v!.wireReference, "UTR9");
  assert.equal(v!.totalMinor, 1_200_000);
  assert.equal(manualInvoiceView({ invoiceNumber: null, status: "created", createdAt: NOW, paidAt: null, amountMinor: 1, currency: "INR", raw }, { seller }), null);
});

test("revenue: a Due manual invoice is not money received; a paid one is, in full (only payroll carries a pass-through)", () => {
  const due = { gateway: "manual", status: "created", amountMinor: 1_000_000, raw: { kind: "manual_invoice", invoiceType: "bulk_package" } };
  const paid = { ...due, status: "paid" };
  const voided = { ...due, status: "void" };
  const counted = (p: typeof due) => isSettledStatus(p.status) && isReceipt(p);
  assert.equal(counted(due), false);
  assert.equal(counted(voided), false);
  assert.equal(counted(paid), true);
  assert.equal(revenueMinorOf(paid), 1_000_000);
  // The paid wire of a payroll invoice still leaves out the salary.
  assert.equal(revenueMinorOf({ amountMinor: 510_500, raw: { kind: "manual_invoice", invoiceType: "payroll", passThroughMinor: 500_000 } }), 10_500);
});
