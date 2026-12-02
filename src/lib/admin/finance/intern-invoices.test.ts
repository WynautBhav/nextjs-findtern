import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import { ledgerGst, type AdminInvoiceRow } from "../invoice-rows.ts";
import { feeRowOf } from "./candidates.ts";
import {
  activeInvoiceKeys, feeDate, filterInvoices, INVOICE_HEADERS, invoiceCsvColumns, invoiceMonthFinding, invoicedFees, invoiceRowOf, invoiceStats, parseInvoiceCols, parseInvoiceFilters,
} from "./intern-invoices.ts";

const fee = (o: Partial<AdminInvoiceRow> & { id: string }): AdminInvoiceRow => ({
  orderId: `o_${o.id}`, amountMinor: 118_000, currency: "INR", status: "paid", createdAt: "2026-11-01T06:00:00Z", paidAt: "2026-11-01T06:00:00Z",
  partyId: `u_${o.id}`, partyName: `Student ${o.id}`, partyEmail: `${o.id}@x.in`, buyer: { name: "x", state: "Rajasthan" }, paidBy: "self", ...o,
});
const MH = { name: "x", state: "Maharashtra" };

/** A mixed ledger: Rajasthan (CGST+SGST) and Maharashtra (IGST), a code, a college, and rows that carry no invoice. */
const sources: AdminInvoiceRow[] = [
  fee({ id: "a", partyName: "Vaibhav", partyEmail: "v@gmail.com", amountMinor: 249_900, paidAt: "2026-11-03T06:00:00Z" }),
  fee({ id: "b", partyName: "Romil", partyEmail: "r@gmail.com", amountMinor: 100_000, buyer: MH, paidBy: "promo", promoCode: "FRESHFREE", discountMinor: 149_900, paidAt: "2026-10-20T06:00:00Z" }),
  fee({ id: "c", partyName: "Asha Rao", partyEmail: "asha@jklu.edu", amountMinor: 59_000, buyer: MH, paidBy: "college", collegeName: "JKLU", paidAt: "2026-11-15T06:00:00Z" }),
  fee({ id: "d", partyName: "Dev Patel", partyEmail: "dev@x.in", amountMinor: 249_900, paidAt: "2026-10-31T19:00:00Z" }), // 1 Nov 00:30 IST
  fee({ id: "e", amountMinor: 0, paidBy: "promo", promoCode: "FREE100" }), // ₹0: no tax invoice
  fee({ id: "f", status: "created", paidAt: null }), // checkout only
  fee({ id: "g", flagOnly: true }), // marked paid outside checkout
];
const fees = sources.map(feeRowOf);
const rows = invoicedFees(fees).map((r) => invoiceRowOf(r, "9987000000"));
const NONE = parseInvoiceFilters({});

test("invoiced fees: only paid rows with a tax invoice", () => {
  assert.deepEqual(invoicedFees(fees).map((r) => r.orderId), ["o_a", "o_b", "o_c", "o_d"]);
});

test("parseInvoiceFilters keeps only values it knows; min and max are rupees", () => {
  assert.deepEqual(parseInvoiceFilters({ q: " asha ", from: "2026-11-01", to: "x", min: "1000", max: "2499.5", promo: "with", gst: "igst", route: "college" }), {
    q: "asha", from: "2026-11-01", to: "", minMinor: 100_000, maxMinor: 249_950, promo: "with", gst: "igst", route: "college", status: "",
  });
  assert.deepEqual(parseInvoiceFilters({ min: "-5", max: "abc", promo: "x", gst: "y", route: "z" }), NONE);
});

test("an old ?status=pending link opens an empty list: a fee with an invoice is a paid one", () => {
  assert.equal(parseInvoiceFilters({ status: "pending" }).status, "pending");
  assert.equal(parseInvoiceFilters({ status: "completed" }).status, "");
  assert.equal(filterInvoices(rows, parseInvoiceFilters({ status: "pending" })).length, 0);
  assert.equal(filterInvoices(rows, parseInvoiceFilters({ status: "completed" })).length, 4);
});

test("search finds name, email and promo, nothing else", () => {
  const ids = (q: string) => filterInvoices(rows, parseInvoiceFilters({ q })).map((r) => r.orderId);
  assert.deepEqual(ids("romil"), ["o_b"]);
  assert.deepEqual(ids("jklu.edu"), ["o_c"]);
  assert.deepEqual(ids("freshfree"), ["o_b"]);
  assert.deepEqual(ids("asha jklu"), ["o_c"]);
  assert.deepEqual(ids("o_a"), []);
});

test("date range is the paid date on India days", () => {
  const ids = (from: string, to: string) => filterInvoices(rows, parseInvoiceFilters({ from, to })).map((r) => r.orderId);
  assert.deepEqual(ids("2026-11-01", "2026-11-30"), ["o_a", "o_c", "o_d"]); // d was paid 00:30 IST on 1 Nov
  assert.deepEqual(ids("2026-10-01", "2026-10-31"), ["o_b"]);
  assert.deepEqual(ids("2026-11-03", ""), ["o_a", "o_c"]);
  assert.equal(feeDate(fees[3]), "2026-10-31T19:00:00Z");
});

test("total band, promo, GST type and route each change the rows", () => {
  const ids = (p: Record<string, string>) => filterInvoices(rows, parseInvoiceFilters(p)).map((r) => r.orderId);
  assert.deepEqual(ids({ min: "1000", max: "2000" }), ["o_b"]);
  assert.deepEqual(ids({ min: "2499" }), ["o_a", "o_d"]);
  assert.deepEqual(ids({ promo: "with" }), ["o_b"]);
  assert.deepEqual(ids({ promo: "none" }), ["o_a", "o_c", "o_d"]);
  assert.deepEqual(ids({ gst: "igst" }), ["o_b", "o_c"]);
  assert.deepEqual(ids({ gst: "cgst" }), ["o_a", "o_d"]);
  assert.deepEqual(ids({ route: "college" }), ["o_c"]);
  assert.deepEqual(ids({ route: "promo", gst: "igst", from: "2026-10-01" }), ["o_b"]);
});

test("strip figures recompute from the filtered rows and their parts add up", () => {
  const all = invoiceStats(rows);
  assert.equal(all.count, 4);
  assert.equal(all.totalMinor, 249_900 + 100_000 + 59_000 + 249_900);
  assert.equal(all.promoMinor, 149_900);
  // GST inside the money = the ledger's own GST over the same rows.
  const ledger = ledgerGst(sources.filter((_, i) => [0, 1, 2, 3].includes(i)));
  assert.equal(all.cgstSgstMinor, ledger.cgstMinor + ledger.sgstMinor);
  assert.equal(all.igstMinor, ledger.igstMinor);
  assert.ok(all.cgstSgstMinor > 0 && all.igstMinor > 0);

  const igst = invoiceStats(filterInvoices(rows, parseInvoiceFilters({ gst: "igst" })));
  assert.deepEqual([igst.count, igst.totalMinor, igst.cgstSgstMinor], [2, 159_000, 0]);
  assert.equal(igst.igstMinor, 100_000 - Math.round(100_000 / 1.18) + (59_000 - Math.round(59_000 / 1.18)));
  const none = invoiceStats([]);
  assert.deepEqual(none, { count: 0, totalMinor: 0, promoMinor: 0, cgstSgstMinor: 0, igstMinor: 0 });
});

test("a fee with CGST/SGST shows one pair; the figure is the sketch's 152.54", () => {
  const romil = invoiceRowOf(feeRowOf(fee({ id: "r", amountMinor: 100_000 })), null);
  assert.equal(romil.gst.cgstMinor + romil.gst.sgstMinor, 15_254);
});

test("the finding names this month's money and students", () => {
  const now = new Date("2026-11-20T10:00:00Z");
  assert.equal(invoiceMonthFinding(rows, now), "₹5,588.00 collected from 3 students this month"); // a, c, d
  assert.equal(invoiceMonthFinding(rows, new Date("2026-12-02T10:00:00Z")), "No invoices this month yet · 4 in all");
  assert.equal(invoiceMonthFinding([], now), "No invoices yet");
  const twice = [...rows, invoiceRowOf(feeRowOf(fee({ id: "a2", partyId: "u_a", amountMinor: 100_000, paidAt: "2026-11-09T06:00:00Z" })), null)];
  assert.equal(invoiceMonthFinding(twice, now), "₹6,588.00 collected from 3 students this month");
});

test("columns: Date and College are opt-in, and the CSV has exactly the on-screen columns in order", () => {
  assert.deepEqual(parseInvoiceCols(undefined), []);
  assert.deepEqual(parseInvoiceCols("college,date,bogus,date"), ["date", "college"]);
  const names = (cols: string) => activeInvoiceKeys(parseInvoiceCols(cols)).map((k) => INVOICE_HEADERS[k]);
  assert.deepEqual(names(""), ["Name", "Email", "Ph. No", "Promo", "Total", "Promo discount", "CGST/SGST", "IGST", "Invoice"]);
  assert.deepEqual(names("date,college"), ["Name", "Email", "Ph. No", "Date", "Promo", "College associated", "Total", "Promo discount", "CGST/SGST", "IGST", "Invoice"]);
  for (const cols of ["", "date", "college", "date,college"]) {
    const header = toCsv([], invoiceCsvColumns(parseInvoiceCols(cols))).split("\r\n")[0].replace("﻿", "");
    assert.equal(header, names(cols).join(","));
  }
});

test("CSV rows: money to two decimals, NA is blank, a formula in a name is neutralised", () => {
  const evil = invoiceRowOf(feeRowOf(fee({ id: "x", partyName: "=HYPERLINK(1)", amountMinor: 100_000, buyer: MH, paidBy: "promo", promoCode: "FRESHFREE", discountMinor: 149_900 })), "9779100000");
  const csv = toCsv([rows[0], evil], invoiceCsvColumns(parseInvoiceCols("date,college"))).split("\r\n");
  assert.equal(csv[1], "Vaibhav,v@gmail.com,9987000000,2026-11-03,,,2499.00,0.00,381.20,,FT-INT-A");
  assert.equal(csv[2], "'=HYPERLINK(1),x@x.in,9779100000,2026-11-01,FRESHFREE,,1000.00,1499.00,,152.54,FT-INT-X");
});
