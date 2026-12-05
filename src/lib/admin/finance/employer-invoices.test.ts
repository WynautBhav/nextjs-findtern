import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import type { AdminInvoiceRow } from "../invoice-rows.ts";
import { paidPaymentRow, pendingPaymentRow } from "./employers.ts";
import {
  CATEGORY_LABEL,
  filterInvoices,
  gstCells,
  INVOICE_CATEGORIES,
  INVOICE_COLUMNS,
  INVOICE_CSV,
  INVOICE_VALUE,
  invoiceCategory,
  invoiceCycle,
  cycleSpan,
  invoiceDay,
  invoiceDocHref,
  pendingCycle,
  invoiceFacets,
  invoiceTotals,
  NO_FILTERS,
  paidInvoiceRow,
  payrollInvoiceRow,
  pendingInvoiceRow,
  type EmployerInvoiceRow,
  type HireOffer,
  type InvoiceCategory,
} from "./employer-invoices.ts";

const HEADERS = [
  "Company name", "FPOC name", "Phone", "Email", "Promo", "Category", "Cycle", "Hiring fees", "Hiring fees + stipend", "Stipend", "Full-time conversion fee",
  "Findtern Pro", "Payroll", "Promo discount", "Total", "Currency", "GST type", "GST amount", "Invoice number", "View + Download", "Invoice date", "Channel", "Status",
];
const CAT_COLS = ["hiring_fee", "hiring_fee_stipend", "stipend", "ft_conversion", "pro", "payroll"] as const;

/* ── fixtures ────────────────────────────────────────────────────────── */

const internship = (): HireOffer => ({ offerDetails: { currency: "INR", duration: "3m", monthlyAmount: 1000 }, currency: "INR" });
const fullTime = (): HireOffer => ({ offerDetails: { currency: "INR", fullTimeOffer: { annualCtc: 600000, jobTitle: "Dev" } }, currency: "INR" });
const ppo = (): HireOffer => ({ offerDetails: { currency: "INR", fullTimeOffer: { annualCtc: 600000, jobTitle: "Dev", baseProposalId: "base" } }, currency: "INR" });
const hires = (...pairs: [string, HireOffer][]) => new Map(pairs);
const raw = (notes: Record<string, unknown>) => ({ notes });

test("the category comes from the order: Pro, conversion, plain full-time, post-paid, monthly, due month, upfront", () => {
  const cat = (r: unknown, h: Map<string, HireOffer> = new Map()) => invoiceCategory({ raw: r, hires: h });
  assert.equal(cat({ kind: "employer_subscription", periodDays: 365 }), "pro");
  // Upfront ("total", no mode, unknown mode): hiring fee + stipend.
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "total" }), hires(["a", internship()])), "hiring_fee_stipend");
  assert.equal(cat(raw({ proposalIds: ["a"] }), hires(["a", internship()])), "hiring_fee_stipend");
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "weird" }), hires(["a", internship()])), "hiring_fee_stipend");
  // Post-paid: the fee alone, or with Month 1.
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "hiring_fee", firstMonthProposalIds: [] }), hires(["a", internship()])), "hiring_fee");
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "hiring_fee", firstMonthProposalIds: ["a"] }), hires(["a", internship()])), "hiring_fee_stipend");
  // A due month is a stipend, whatever the mode on the order says.
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "monthly", dueProposalIds: ["a"] }), hires(["a", internship()])), "stipend");
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "hiring_fee", dueProposalIds: ["a"] }), hires(["a", internship()])), "stipend");
  // Monthly: a later instalment is a stipend; the first one recorded a hiring fee, so it carries it.
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "monthly", perHireFeeMinor: { a: 0 } }), hires(["a", internship()])), "stipend");
  assert.equal(cat(raw({ proposalIds: ["a"], paymentMode: "monthly", perHireFeeMinor: { a: 500000 } }), hires(["a", internship()])), "hiring_fee_stipend");
  // Full-time: a conversion (PPO) is its own category, a plain full-time hire is a Hiring fee.
  assert.equal(cat(raw({ proposalIds: ["a"] }), hires(["a", ppo()])), "ft_conversion");
  assert.equal(cat(raw({ proposalIds: ["a"] }), hires(["a", fullTime()])), "hiring_fee");
  // Several conversions stay a conversion; a cart that mixes kinds takes the wider bucket.
  assert.equal(cat(raw({ proposalIds: ["a", "b"] }), hires(["a", ppo()], ["b", ppo()])), "ft_conversion");
  assert.equal(cat(raw({ proposalIds: ["a", "b"] }), hires(["a", ppo()], ["b", internship()])), "hiring_fee_stipend");
  assert.equal(cat(raw({ proposalIds: ["a", "b"], paymentMode: "hiring_fee" }), hires(["a", ppo()], ["b", internship()])), "hiring_fee");
  assert.equal(cat(raw({ proposalIds: ["a", "b"], paymentMode: "monthly", dueProposalIds: ["a", "b"] }), hires(["a", internship()], ["b", internship()])), "stipend");
  // No hire on the order (or one that no longer exists): read by mode as one internship.
  assert.equal(cat(raw({ paymentMode: "hiring_fee" })), "hiring_fee");
  assert.equal(cat(null), "hiring_fee_stipend");
  assert.equal(cat(raw({ proposalIds: ["gone"], paymentMode: "monthly", dueProposalIds: ["gone"] })), "stipend");
});

/* ── 24+ rows: every category, both currencies, a mixed channel, Pro, pending ── */

let n = 0;
const order = (o: Partial<AdminInvoiceRow> = {}): AdminInvoiceRow => {
  n += 1;
  return {
    id: `ord${n}`, orderId: `o_${n}`, invoiceNumber: `021126-${100 + n}`, displayNumber: `0${n}1126-0${n}`, amountMinor: 118000 + n * 1000, currency: "INR", status: "paid",
    paidAt: `2026-11-${String(1 + (n % 27)).padStart(2, "0")}T06:00:00Z`, createdAt: "2026-11-01T00:00:00Z", partyId: `e${n % 6}`, partyName: `Company ${n % 6}`, partyEmail: `c${n % 6}@co.test`,
    buyer: n % 3 === 0 ? { name: "B", state: "Maharashtra", country: "India" } : { name: "B", state: "Rajasthan", country: "India" },
    kind: "Internship", channel: n % 4 === 0 ? "Drive" : n % 4 === 1 ? "Normal" : "Mixed", paidState: "Paid", hiringFeeMinor: 500000, ...o,
  };
};
const contact = (i: number) => ({ fpoc: `Person ${i}`, email: `c${i}@co.test`, phone: `+91 90000 0000${i}` });
const PLAN: [InvoiceCategory, Partial<AdminInvoiceRow>][] = [];
for (let i = 0; i < 4; i++) for (const c of INVOICE_CATEGORIES) PLAN.push([c, c === "pro" ? { kind: "Pro subscription", channel: null } : {}]);
// Both currencies, a promo, a free (waived) order with no GST, a Pro in dollars.
PLAN[1][1] = { currency: "USD", amountMinor: 20000, buyer: { name: "US", country: "United States" } };
PLAN[2][1] = { promoCode: "SAVE10", discountMinor: 10000 };
PLAN[4][1] = { kind: "Pro subscription", channel: null, currency: "USD", amountMinor: 9900, buyer: { name: "US", country: "United States" } };
PLAN[6][1] = { amountMinor: 0 };

const paidRows: EmployerInvoiceRow[] = PLAN.map(([c, o], i) => paidInvoiceRow(order(o), c, contact(i)));
const pendRaw = (id: string, type: "internship" | "fulltime", drive: string | null, currency = "INR") =>
  pendingPaymentRow({ id, employerId: "e9", company: "Pending Co", candidate: "Asha Rao", driveId: drive, offerDetails: type === "fulltime" ? { currency, fullTimeOffer: { annualCtc: 600000 } } : { currency, totalPrice: 5000, monthlyAmount: 1000, duration: "3m" }, currency, buyer: { state: "Rajasthan", country: "India" }, at: "2026-11-20T00:00:00Z" }, undefined);
const pendingRows = [
  pendingInvoiceRow(pendRaw("p1", "internship", null), false, contact(7)),
  pendingInvoiceRow(pendRaw("p2", "internship", "drive1"), false, contact(7)),
  pendingInvoiceRow(pendRaw("p3", "fulltime", "drive1"), true, contact(7)),
  pendingInvoiceRow(pendRaw("p4", "fulltime", null), false, contact(7)),
];
const payrollContact = { fpoc: "Ravi", email: "ravi@acme.test", phone: "+91 98" };
const payrollRows = [
  payrollInvoiceRow({ id: "pr1", employerId: "e1", company: "Acme", status: "paid", amountMinor: 5_500_000, currency: "INR", invoiceNumber: "041226-20", paidAt: "2026-12-04T10:00:00Z", raw: { kind: "manual_invoice", invoiceType: "payroll_engagement", month: "2026-11-01", issuedAt: "2026-12-01T09:00:00Z" } }, payrollContact),
  payrollInvoiceRow({ id: "pr2", employerId: "e2", company: "Globex", status: "pending", amountMinor: 420_000, currency: "USD", invoiceNumber: "051226-21", paidAt: null, raw: { kind: "manual_invoice", invoiceType: "payroll", period: { start: "2026-12-01" }, issuedAt: "2026-12-05T09:00:00Z" } }, payrollContact),
];
const rows = [...paidRows, ...pendingRows, ...payrollRows];
const paidCount = rows.filter((r) => r.state === "paid").length;
const pendingCount = rows.filter((r) => r.state === "pending").length;
const inChannelOk = (r: EmployerInvoiceRow) => r.channel === "drive" || r.channel === "mixed";

test("the fixture covers 20+ rows, every category, both currencies and a mixed channel", () => {
  assert.ok(rows.length >= 24);
  for (const c of INVOICE_CATEGORIES) assert.ok(rows.some((r) => r.category === c), c);
  assert.ok(rows.some((r) => r.currency === "USD") && rows.some((r) => r.currency === "INR"));
  assert.ok(rows.some((r) => r.channel === "mixed"));
});

test("paid rows read the same GST, promo and invoice number as the Payments tab", () => {
  for (const o of [order(), order({ kind: "Full-time", channel: "Drive" }), order({ promoCode: "X10", discountMinor: 5000 }), order({ currency: "USD", amountMinor: 10000, buyer: { name: "U", country: "United States" } })]) {
    const mine = paidInvoiceRow(o, "hiring_fee", contact(1));
    const theirs = paidPaymentRow(o)!;
    assert.equal(mine.totalMinor, theirs.amountMinor);
    assert.equal(mine.number, theirs.invoice!.number);
    assert.equal(mine.promoCode, theirs.promo!.codeLabel);
    assert.equal(mine.discountMinor, theirs.promo!.discountMinor);
    assert.deepEqual(gstCells(theirs.gst, theirs.currency), { type: mine.gstType, minor: mine.gstMinor });
    assert.equal(mine.channel, theirs.channel);
  }
  assert.equal(paidInvoiceRow(order({ displayNumber: null, invoiceNumber: "FT/2026-27/0001" }), "stipend", contact(1)).number, "FT/2026-27/0001");
  assert.equal(paidInvoiceRow(order({ displayNumber: "180126-01", invoiceNumber: "x" }), "stipend", contact(1)).number, "180126-01");
});

test("GST type and amount: IGST, CGST+SGST, export, none", () => {
  assert.deepEqual(gstCells({ cgstMinor: 0, sgstMinor: 0, igstMinor: 18000 }, "INR"), { type: "IGST", minor: 18000 });
  assert.deepEqual(gstCells({ cgstMinor: 9000, sgstMinor: 9000, igstMinor: 0 }, "INR"), { type: "CGST+SGST", minor: 18000 });
  assert.deepEqual(gstCells({ cgstMinor: 0, sgstMinor: 0, igstMinor: 0 }, "USD"), { type: "Export, no GST", minor: null });
  assert.deepEqual(gstCells({ cgstMinor: 0, sgstMinor: 0, igstMinor: 0 }, "INR"), { type: null, minor: null });
  assert.equal(rows.find((r) => r.currency === "USD")!.gstType, "Export, no GST");
  assert.ok(rows.some((r) => r.gstType === "CGST+SGST") && rows.some((r) => r.gstType === "IGST") && rows.some((r) => r.gstType === null));
});

test("a promo shows its code and discount, and the category amount is the price before it", () => {
  const r = paidRows[2];
  assert.equal(r.promoCode, "SAVE10");
  assert.equal(r.discountMinor, 10000);
  assert.equal(r.grossMinor - r.discountMinor, r.totalMinor);
  assert.equal(INVOICE_VALUE.discount(r), "100.00");
  assert.equal(INVOICE_VALUE.discount(paidRows[0]), "");
});

test("the category's amount is in exactly one amount column, the other four are empty", () => {
  for (const r of rows) {
    const filled = CAT_COLS.filter((k) => INVOICE_VALUE[k](r) !== "");
    assert.deepEqual(filled, [r.category], `${r.key} ${r.category}`);
    assert.equal(INVOICE_VALUE[r.category](r), (r.grossMinor / 100).toFixed(2));
    assert.equal(INVOICE_VALUE.category(r), CATEGORY_LABEL[r.category]);
  }
});

test("pending rows: accepted unpaid offers, priced as the checkout will, no invoice yet", () => {
  const [p1, p2, p3, p4] = pendingRows;
  assert.deepEqual(pendingRows.map((r) => r.state), ["pending", "pending", "pending", "pending"]);
  assert.deepEqual([p1.category, p2.category, p3.category, p4.category], ["hiring_fee_stipend", "hiring_fee_stipend", "ft_conversion", "hiring_fee"]);
  assert.deepEqual([p1.channel, p2.channel, p3.channel], ["normal", "drive", "drive"]);
  assert.ok(p1.totalMinor > 0);
  assert.equal(p1.number, null);
  assert.equal(invoiceDocHref(p1), null);
  assert.equal(INVOICE_VALUE.doc(p1), "");
});

test("View + Download opens the existing employer invoice document for a paid, numbered row only", () => {
  const r = paidRows[0];
  assert.equal(invoiceDocHref(r), `/api/admin/finance/document?kind=invoice&id=${r.orderRowId}&party=employer`);
  assert.equal(invoiceDocHref({ orderRowId: "x", number: null }), null);
});

test("payroll invoices: their own category, no GST (export for USD), month as cycle, opened as a manual invoice", () => {
  const [inr, usd] = payrollRows;
  assert.deepEqual([inr.category, inr.state, inr.cycle, inr.gstType, inr.gstMinor, inr.at], ["payroll", "paid", "Nov 2026", null, null, "2026-12-04T10:00:00.000Z"]);
  assert.deepEqual([usd.state, usd.cycle, usd.gstType, usd.currency, usd.at], ["pending", "Dec 2026", "Export, no GST", "USD", "2026-12-05T09:00:00Z"]);
  assert.equal(invoiceDocHref(inr), "/api/admin/finance/document?kind=manual&id=pr1&party=employer");
  assert.equal(INVOICE_VALUE.payroll(inr), "55000.00");
  assert.deepEqual(filterInvoices(rows, { ...NO_FILTERS, category: "payroll" }), rows.filter((r) => r.category === "payroll"));
  assert.ok(payrollRows.every((r) => filterInvoices(rows, { ...NO_FILTERS, category: "payroll" }).includes(r)));
});

test("filters: category, channel (a mixed order is under both), status and currency", () => {
  const drive = filterInvoices(rows, { ...NO_FILTERS, channel: "drive" });
  const normal = filterInvoices(rows, { ...NO_FILTERS, channel: "normal" });
  const mixed = rows.filter((r) => r.channel === "mixed");
  assert.ok(mixed.length > 1);
  for (const r of mixed) assert.ok(drive.includes(r) && normal.includes(r));
  assert.equal(drive.length, rows.filter((r) => r.channel === "drive").length + mixed.length);
  assert.ok(drive.every(inChannelOk));
  // Pro has no channel: under neither pill, but in All.
  assert.ok(rows.filter((r) => r.category === "pro").every((r) => !drive.includes(r) && !normal.includes(r)));
  assert.equal(filterInvoices(rows, { ...NO_FILTERS, status: "pending" }).length, pendingCount);
  assert.equal(filterInvoices(rows, { ...NO_FILTERS, status: "paid" }).length, paidCount);
  assert.equal(filterInvoices(rows, { ...NO_FILTERS, currency: "USD" }).length, rows.filter((r) => r.currency === "USD").length);
  assert.equal(filterInvoices(rows, { ...NO_FILTERS, category: "pro" }).length, rows.filter((r) => r.category === "pro").length);
  // Filters combine.
  const both = filterInvoices(rows, { ...NO_FILTERS, category: "hiring_fee_stipend", channel: "drive", status: "paid", currency: "INR" });
  assert.ok(both.length > 0 && both.every((r) => r.category === "hiring_fee_stipend" && r.state === "paid" && r.currency === "INR" && inChannelOk(r)));
  assert.equal(filterInvoices(rows, NO_FILTERS).length, rows.length);
});

test("each pill's count is the length of the list it opens, the other filters kept", () => {
  const f = { ...NO_FILTERS, status: "paid" as const };
  const facets = invoiceFacets(rows, f);
  for (const c of INVOICE_CATEGORIES) assert.equal(facets.category[c], filterInvoices(rows, { ...f, category: c }).length);
  assert.equal(facets.category.all, paidCount);
  assert.equal(facets.channel.drive, filterInvoices(rows, { ...f, channel: "drive" }).length);
  assert.equal(facets.status.pending, pendingCount);
  assert.equal(facets.status.all, rows.length);
  assert.equal(facets.currency.INR + facets.currency.USD, paidCount);
  // Categories add up to the total (every row has one).
  assert.equal(INVOICE_CATEGORIES.reduce((s, c) => s + facets.category[c], 0), facets.category.all);
});

test("totals keep rupees and dollars apart, paid apart from pending", () => {
  const t = invoiceTotals(rows);
  const sum = (state: "paid" | "pending", c: "INR" | "USD") => rows.filter((r) => r.state === state && r.currency === c).reduce((s, r) => s + r.totalMinor, 0);
  assert.deepEqual(t.paid, { inr: sum("paid", "INR"), usd: sum("paid", "USD") });
  assert.deepEqual(t.pending, { inr: sum("pending", "INR"), usd: sum("pending", "USD") });
  assert.ok(t.paid.inr > 0 && t.paid.usd > 0);
  assert.equal(t.paidCount, paidCount);
  assert.equal(t.pendingCount, pendingCount);
  assert.deepEqual(invoiceTotals([]), { paid: { inr: 0, usd: 0 }, pending: { inr: 0, usd: 0 }, paidCount: 0, pendingCount: 0 });
});

test("the CSV header is the owner's 21 columns in order, and is the table's column list", () => {
  assert.deepEqual(INVOICE_COLUMNS.map((c) => c.header), HEADERS);
  assert.deepEqual(INVOICE_CSV.map((c) => c.header), HEADERS);
  const csv = toCsv(rows, INVOICE_CSV).replace(/^﻿/, "").split("\r\n");
  assert.deepEqual(csv[0].split(","), HEADERS);
  assert.equal(csv.length, rows.length + 2); // header + rows + trailing newline
  // Every body line has as many cells as the header (no quoting slip shifts a column).
  for (const line of csv.slice(1, -1)) assert.equal(line.match(/(?:"(?:[^"]|"")*"|[^,]*)(?:,|$)/g)!.length - 1, HEADERS.length);
  // The table draws exactly these columns: built from INVOICE_COLUMNS, none hidden by default.
  const src = readFileSync(new URL("../../../components/admin/finance/employer-invoices-table.tsx", import.meta.url), "utf8");
  assert.match(src, /INVOICE_COLUMNS\.map/);
  assert.doesNotMatch(src, /defaultHidden/);
});

test("CSV rows carry the values the screen shows, dash cells blank", () => {
  const r = paidRows[0];
  const cells = Object.fromEntries(INVOICE_COLUMNS.map((c) => [c.key, INVOICE_VALUE[c.key](r)]));
  assert.equal(cells.company, r.company);
  assert.equal(cells.total, (r.totalMinor / 100).toFixed(2));
  assert.equal(cells.currency, "INR");
  assert.equal(cells.status, "Paid");
  assert.match(cells.date, /^2026-11-\d\d$/);
  const usdPro = paidRows[4];
  assert.equal(usdPro.category, "pro");
  assert.equal(INVOICE_VALUE.pro(usdPro), "99.00");
  assert.equal(INVOICE_VALUE.gstAmount(usdPro), "");
  assert.equal(INVOICE_VALUE.channel(usdPro), "");
  assert.equal(INVOICE_VALUE.channel({ ...r, channel: "mixed" }), "Drive + Normal");
  assert.equal(INVOICE_VALUE.status(pendingRows[0]), "Pending");
});

test("cycle: which month(s) each payment was for, per the same month-to-order rule as Stipend and Refunds", () => {
  const h = hires(["a", internship()], ["b", internship()], ["f", fullTime()]);
  const up = { id: "u1", status: "paid", paidAt: "2026-10-01T05:00:00Z", raw: raw({ proposalIds: ["a"], paymentMode: "total" }) };
  // Monthly hire b: three orders, one month each, oldest first.
  const m1 = { id: "m1", status: "paid", paidAt: "2026-10-02T05:00:00Z", raw: raw({ proposalIds: ["b"], paymentMode: "monthly" }) };
  const m2 = { id: "m2", status: "paid", paidAt: "2026-11-02T05:00:00Z", raw: raw({ proposalIds: ["b"], paymentMode: "monthly" }) };
  const m3 = { id: "m3", status: "paid", paidAt: "2026-12-02T05:00:00Z", raw: raw({ proposalIds: ["b"], paymentMode: "monthly" }) };
  const all = [up, m1, m2, m3];
  assert.equal(invoiceCycle(up, h, all), "Months 1–3 of 3");
  assert.equal(invoiceCycle(m1, h, all), "Month 1 of 3");
  assert.equal(invoiceCycle(m2, h, all), "Month 2 of 3");
  assert.equal(invoiceCycle(m3, h, all), "Month 3 of 3");
  // Two hires on one upfront order, same months: one label and the count.
  const two = { id: "t", status: "paid", paidAt: "2026-10-03T05:00:00Z", raw: raw({ proposalIds: ["a", "b"], paymentMode: "total" }) };
  assert.equal(invoiceCycle(two, h, [two]), "Months 1–3 of 3 · 2 hires");
  // Full-time and Pro have no months.
  assert.equal(invoiceCycle({ id: "f1", status: "paid", raw: raw({ proposalIds: ["f"] }) }, h, []), null);
  assert.equal(invoiceCycle({ id: "p1", status: "paid", raw: { notes: { purpose: "employer_subscription" }, subscription: { plan: "pro" } } }, h, []), null);
  assert.equal(pendingCycle({ fullTime: null, months: 2 }), "Months 1–2 of 2");
  assert.equal(pendingCycle({ fullTime: {}, months: 0 }), null);
});

test("date filter: From and To are India days, both included; an open end is open", () => {
  const rows = [...paidRows, ...pendingRows];
  const days = rows.map(invoiceDay).filter(Boolean).sort();
  const mid = days[Math.floor(days.length / 2)];
  const from = filterInvoices(rows, { ...NO_FILTERS, from: mid });
  const to = filterInvoices(rows, { ...NO_FILTERS, to: mid });
  assert.equal(from.length, days.filter((d) => d >= mid).length);
  assert.equal(to.length, days.filter((d) => d <= mid).length);
  assert.equal(filterInvoices(rows, { ...NO_FILTERS, from: mid, to: mid }).length, days.filter((d) => d === mid).length);
  assert.ok(rows.length >= 20, "tested with 20+ rows");
  // Dates combine with the pills.
  assert.ok(filterInvoices(rows, { ...NO_FILTERS, from: mid, status: "paid" }).every((r) => r.state === "paid" && invoiceDay(r) >= mid));
});

test("cycleSpan reads the Cycle label back as months for the segmented bar", () => {
  assert.deepEqual(cycleSpan("Month 2 of 6"), { from: 2, to: 2, of: 6 });
  assert.deepEqual(cycleSpan("Months 1–3 of 3"), { from: 1, to: 3, of: 3 });
  assert.deepEqual(cycleSpan("Months 3–4 of 6 · 2 hires"), { from: 3, to: 4, of: 6 });
  assert.equal(cycleSpan("Mixed months"), null);
  assert.equal(cycleSpan(null), null);
  assert.equal(cycleSpan("Month 7 of 6"), null);
});
