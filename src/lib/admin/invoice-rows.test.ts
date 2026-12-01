import assert from "node:assert/strict";
import { test } from "node:test";

import {
  displayInvoiceNumber,
  displayStatus,
  filterInvoiceRows,
  hasInvoiceDoc,
  hasTaxInvoice,
  inDateRange,
  INVOICE_KINDS,
  invoiceFilters,
  paidByOf,
  promoCodeOptions,
  sortInvoiceRows,
  type AdminInvoiceRow,
} from "./invoice-rows.ts";

const row = (over: Partial<AdminInvoiceRow>): AdminInvoiceRow => ({
  id: "abcdef12-0000",
  orderId: "order_1",
  amountMinor: 249900,
  currency: "INR",
  status: "paid",
  paidAt: "2026-08-01T10:00:00.000Z",
  createdAt: "2026-08-01T09:00:00.000Z",
  partyId: "u1",
  partyName: "Asha K",
  partyEmail: "asha@example.com",
  buyer: { name: "Asha K" },
  ...over,
});

const none = invoiceFilters({});

test("tax invoice only for paid rows with money (ADM-06)", () => {
  assert.equal(hasTaxInvoice(row({})), true);
  assert.equal(hasTaxInvoice(row({ status: "created" })), false);
  assert.equal(hasTaxInvoice(row({ status: "failed" })), false);
  assert.equal(hasTaxInvoice(row({ amountMinor: 0 })), false);
  assert.equal(displayInvoiceNumber(row({ status: "created" }), "FT-INT"), null);
  assert.equal(displayInvoiceNumber(row({}), "FT-INT"), "FT-INT-ABCDEF12");
  assert.equal(displayInvoiceNumber(row({ invoiceNumber: "FT/2026-27/0007" }), "FT-INT"), "FT/2026-27/0007");
});

test("search matches invoice number and interns (ADM-03, ADM-11)", () => {
  const rows = [row({ id: "r1", invoiceNumber: "FT/2026-27/0007" }), row({ id: "r2", interns: "Ravi M; Neha S" })];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ q: "0007" }), "INV").map((r) => r.id), ["r1"]);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ q: "neha" }), "INV").map((r) => r.id), ["r2"]);
});

test("promo applied / per-code filters count legacy discounts (ADM-02, ADM-12)", () => {
  const rows = [
    row({ id: "a", promoCode: "CAMPUS99", discountMinor: 247401 }),
    row({ id: "b", promoCode: null, discountMinor: 50000 }),
    row({ id: "c" }),
  ];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ promo: "with" }), "X").map((r) => r.id), ["a", "b"]);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ promo: "without" }), "X").map((r) => r.id), ["c"]);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ code: "campus99" }), "X").map((r) => r.id), ["a"]);
  assert.deepEqual(promoCodeOptions([...rows, row({ promoCode: "campus99" })]), ["CAMPUS99"]);
});

test("status 'paid' is paid only; dates are inclusive in India time", () => {
  const rows = [row({ id: "p", status: "paid" }), row({ id: "x", status: "captured" }), row({ id: "c", status: "created" })];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "paid" }), "X").map((r) => r.id), ["p"]);
  // 20:00 UTC on 31 Jul is 1 Aug in India.
  assert.equal(inDateRange("2026-07-31T20:00:00.000Z", "2026-08-01", "2026-08-01"), true);
  assert.equal(inDateRange("2026-07-31T10:00:00.000Z", "2026-08-01", ""), false);
  assert.equal(inDateRange(null, "", ""), true);
  assert.deepEqual(filterInvoiceRows([row({})], none, "X").length, 1);
  assert.equal(invoiceFilters({ from: "01/08/2026" }).from, "");
});

test("sorting by amount and date", () => {
  const rows = [row({ id: "s", amountMinor: 100 }), row({ id: "l", amountMinor: 900, paidAt: "2026-09-01T00:00:00.000Z" })];
  assert.deepEqual(sortInvoiceRows(rows, "amount", "desc").map((r) => r.id), ["l", "s"]);
  assert.deepEqual(sortInvoiceRows(rows, "date", "asc").map((r) => r.id), ["s", "l"]);
});

test("status filter: 'refunded' keeps any order with money back, 'review' keeps flagged orders", () => {
  const rows = [
    row({ id: "a", orderId: "order_a" }),
    row({ id: "b", orderId: "order_b", refundedMinor: 1000 }),
    row({ id: "c", orderId: "order_c", needsReview: true, reviewReasons: ["A second payment came in"] }),
  ];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "refunded" }), "INV").map((r) => r.id), ["b"]);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "review" }), "INV").map((r) => r.id), ["c"]);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "paid" }), "INV").map((r) => r.id), ["a", "b", "c"]);
});

test("displayStatus: a paid order with money back reads partially refunded or refunded; unpaid rows keep their own status", () => {
  assert.equal(displayStatus({ status: "paid", amountMinor: 1000, refundedMinor: 0 }), "paid");
  assert.equal(displayStatus({ status: "paid", amountMinor: 1000 }), "paid");
  assert.equal(displayStatus({ status: "paid", amountMinor: 1000, refundedMinor: 400 }), "partially_refunded");
  assert.equal(displayStatus({ status: "paid", amountMinor: 1000, refundedMinor: 1000 }), "refunded");
  assert.equal(displayStatus({ status: "failed", amountMinor: 1000, refundedMinor: 0 }), "failed");
  assert.equal(displayStatus({ status: "created", amountMinor: 1000 }), "created");
});

test("an intern marked paid only by the profile flag has no tax invoice and no made-up number", () => {
  const flagged = row({ id: "flag-3d2538bd-9f25", flagOnly: true });
  assert.equal(hasTaxInvoice(flagged), false);
  assert.equal(displayInvoiceNumber(flagged, "FT-INT"), null);
  assert.equal(hasTaxInvoice(row({ id: "abcdef12-0000" })), true);
  assert.equal(displayInvoiceNumber(row({ id: "abcdef12-0000" }), "FT-INT"), "FT-INT-ABCDEF12");
  assert.equal(displayInvoiceNumber(row({ flagOnly: true, invoiceNumber: "FT/2026-27/0001" }), "FT-INT"), "FT/2026-27/0001");
});

test("no invoice number is shown for a payment that was not received, even if one is stored", () => {
  for (const status of ["created", "failed", "pending"]) {
    const r = row({ status, invoiceNumber: "FT/2026-27/0009", displayNumber: "FT/2026-27/0009" });
    assert.equal(hasTaxInvoice(r), false, status);
    assert.equal(displayInvoiceNumber(r, "FT-INT"), null, status);
  }
  for (const status of ["paid", "refunded", "partially_refunded"]) {
    assert.equal(displayInvoiceNumber(row({ status, invoiceNumber: "FT/2026-27/0009" }), "FT-INT"), "FT/2026-27/0009", status);
  }
});

test("Paid by: students map onto Self / College / Promo / Waived by Billing's cohort, unpaid has none", () => {
  assert.equal(paidByOf("full"), "self");
  assert.equal(paidByOf("college"), "college");
  assert.equal(paidByOf("promo"), "promo");
  assert.equal(paidByOf("waived"), "waived");
  assert.equal(paidByOf("unpaid"), null);
});

test("Paid by filter keeps exactly one route, counts add up to the settled rows, and the college name is searchable", () => {
  const rows = [
    row({ id: "s1", paidBy: "self" }),
    row({ id: "s2", paidBy: "self" }),
    row({ id: "s3", paidBy: "self" }),
    row({ id: "c1", paidBy: "college", collegeName: "JKLU" }),
    row({ id: "c2", paidBy: "college", collegeName: "Poornima" }),
    row({ id: "p1", paidBy: "promo", promoCode: "CAMPUS50" }),
    row({ id: "w1", paidBy: "waived", amountMinor: 0 }),
    row({ id: "u1", status: "created", paidBy: null }),
  ];
  const ids = (paidBy: string) => filterInvoiceRows(rows, invoiceFilters({ paidby: paidBy }), "FT-INT").map((r) => r.id);
  assert.deepEqual(ids("self"), ["s1", "s2", "s3"]);
  assert.deepEqual(ids("college"), ["c1", "c2"]);
  assert.deepEqual(ids("promo"), ["p1"]);
  assert.deepEqual(ids("waived"), ["w1"]);
  assert.equal(ids("self").length + ids("college").length + ids("promo").length + ids("waived").length, rows.length - 1);
  assert.equal(invoiceFilters({ paidby: "nonsense" }).paidBy, "");
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ q: "poornima" }), "FT-INT").map((r) => r.id), ["c2"]);
});

test("status 'refunded' also keeps rows whose stored status already says refunded (college orders)", () => {
  const rows = [row({ id: "a" }), row({ id: "b", status: "refunded" }), row({ id: "c", status: "partially_refunded" })];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "refunded" }), "X").map((r) => r.id), ["b", "c"]);
});

test("a college order: its invoice is the seat batch's serial; no serial means no document and no made-up number", () => {
  assert.equal(INVOICE_KINDS.college.party, "College");
  const withSerial = row({ id: "o1", invoiceNumber: "021126-124", invoiceBatchId: "batch-1" });
  const noSerial = row({ id: "o2", invoiceBatchId: null });
  assert.equal(hasInvoiceDoc(withSerial), true);
  assert.equal(displayInvoiceNumber(withSerial, "FT-COL"), "021126-124");
  assert.equal(hasInvoiceDoc(noSerial), false);
  assert.equal(displayInvoiceNumber(noSerial, "FT-COL"), null);
  // A refunded college order keeps its invoice; an employer or intern row follows hasTaxInvoice.
  assert.equal(hasInvoiceDoc(row({ status: "refunded", invoiceBatchId: "b" })), true);
  assert.equal(hasInvoiceDoc(row({})), true);
  assert.equal(hasInvoiceDoc(row({ status: "created" })), false);
});
