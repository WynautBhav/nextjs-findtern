import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addressMissing,
  collegeRouteOf,
  displayInvoiceNumber,
  feeSegments,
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

test("address missing: a paid rupee fee whose frozen or profile state or PIN is absent or invalid", () => {
  const ok = { name: "A", state: "Rajasthan", pincode: "302001" };
  assert.equal(addressMissing(row({ buyer: ok })), false);
  assert.equal(addressMissing(row({ buyer: { name: "A", state: "Rajasthan" } })), true);
  assert.equal(addressMissing(row({ buyer: { name: "A", pincode: "302001" } })), true);
  assert.equal(addressMissing(row({ buyer: { name: "A", state: "Goa", pincode: "40300" } })), true);
  // nothing to tax: unpaid, a free fee, a dollar fee
  assert.equal(addressMissing(row({ buyer: { name: "A" }, status: "created" })), false);
  assert.equal(addressMissing(row({ buyer: { name: "A" }, amountMinor: 0 })), false);
  assert.equal(addressMissing(row({ buyer: { name: "A" }, currency: "USD" })), false);
});

test("the Address filter keeps exactly the rows addressMissing flags", () => {
  const ok = { name: "A", state: "Rajasthan", pincode: "302001" };
  const rows = [row({ id: "a", buyer: ok }), row({ id: "b", buyer: { name: "B" } }), row({ id: "c", buyer: { name: "C", state: "Goa" } }), row({ id: "d", buyer: ok })];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ address: "missing" }), "FT-INT").map((r) => r.id), ["b", "c"]);
  assert.equal(invoiceFilters({ address: "x" }).address, "");
  assert.equal(filterInvoiceRows(rows, none, "FT-INT").length, 4);
});

test("the college route splits into college code and other routes by how the student joined", () => {
  assert.equal(collegeRouteOf("college_code", []), "code");
  assert.equal(collegeRouteOf("promo", []), "code");
  for (const r of ["tpo", "drive_code", "roster"]) assert.equal(collegeRouteOf(r, []), "other");
  // no live membership: the payment rows say it (a college code writes raw.collegePromo, a drive writes the waiver gateway)
  assert.equal(collegeRouteOf(null, [{ gateway: "free", raw: { collegePromo: true } }]), "code");
  assert.equal(collegeRouteOf(null, [{ gateway: "college_drive", raw: {} }]), "other");
  assert.equal(collegeRouteOf(null, []), "other");
});

test("the College route filter keeps one of the two, and together they are the College rows", () => {
  const rows = [
    row({ id: "c1", paidBy: "college", collegeRoute: "code" }),
    row({ id: "c2", paidBy: "college", collegeRoute: "code" }),
    row({ id: "c3", paidBy: "college", collegeRoute: "other" }),
    row({ id: "s1", paidBy: "self" }),
  ];
  const ids = (v: string) => filterInvoiceRows(rows, invoiceFilters({ paidby: "college", collegeroute: v }), "FT-INT").map((r) => r.id);
  assert.deepEqual(ids("code"), ["c1", "c2"]);
  assert.deepEqual(ids("other"), ["c3"]);
  assert.deepEqual(ids(""), ["c1", "c2", "c3"]);
});

test("fee segments: counts and money per segment, rupees and dollars apart, parts add up to the paid rows", () => {
  const rows = [
    row({ id: "f1", paidBy: "self", amountMinor: 249900 }),
    row({ id: "f2", paidBy: "self", amountMinor: 249900 }),
    row({ id: "f3", paidBy: "self", amountMinor: 3000, currency: "USD" }),
    row({ id: "p1", paidBy: "promo", amountMinor: 124900 }),
    row({ id: "p2", paidBy: "promo", amountMinor: 100000 }),
    row({ id: "c1", paidBy: "college", collegeRoute: "code", amountMinor: 0, gateway: "free" }),
    row({ id: "c2", paidBy: "college", collegeRoute: "other", amountMinor: 0, gateway: "college_drive" }),
    row({ id: "c3", paidBy: "college", collegeRoute: "other", amountMinor: 0, gateway: "free" }),
    row({ id: "w1", paidBy: "waived", amountMinor: 0, gateway: "promo_full_waiver" }),
    row({ id: "m1", paidBy: "self", amountMinor: 249900, flagOnly: true }),
    row({ id: "u1", status: "created", paidBy: null, amountMinor: 249900 }),
    row({ id: "x1", status: "failed", paidBy: "self", amountMinor: 249900 }),
  ];
  const segs = Object.fromEntries(feeSegments(rows).map((s) => [s.key, s]));
  assert.deepEqual([segs.self.count, segs.self.inrMinor, segs.self.usdMinor], [4, 499800, 3000]); // the marked-paid row counts, its money does not
  assert.deepEqual([segs.promo.count, segs.promo.inrMinor], [2, 224900]);
  assert.deepEqual([segs.college_code.count, segs.college_code.inrMinor], [1, 0]);
  assert.deepEqual([segs.college_other.count, segs.college_other.inrMinor], [2, 0]);
  assert.deepEqual([segs.waived.count, segs.waived.inrMinor], [1, 0]);
  const total = feeSegments(rows).reduce((n, s) => n + s.count, 0);
  assert.equal(total, rows.filter((r) => r.status === "paid" && r.paidBy).length);
  assert.equal(feeSegments(rows).map((s) => s.key).join(), "self,promo,college_code,college_other,waived");
});

test("Type, Channel and Paid filters keep exactly the rows they name, and the groups add up", () => {
  const rows = [
    row({ id: "1", kind: "Internship", channel: "Normal", paidState: "Paid" }),
    row({ id: "2", kind: "Internship", channel: "Drive", paidState: "Paid" }),
    row({ id: "3", kind: "Full-time", channel: "Drive", paidState: "Pending", status: "created" }),
    row({ id: "4", kind: "Mixed", channel: "Mixed", paidState: "Paid" }),
    row({ id: "5", kind: "Pro subscription", channel: null, paidState: "Pending", status: "failed" }),
    row({ id: "6", kind: "Other", channel: null, paidState: "Paid" }),
  ];
  const ids = (params: Record<string, string>) => filterInvoiceRows(rows, invoiceFilters(params), "INV").map((r) => r.id);
  assert.deepEqual(ids({ type: "internship" }), ["1", "2"]);
  assert.deepEqual(ids({ type: "fulltime" }), ["3"]);
  assert.deepEqual(ids({ type: "pro" }), ["5"]);
  assert.deepEqual(ids({ channel: "drive" }), ["2", "3"]);
  assert.deepEqual(ids({ channel: "normal" }), ["1"]);
  assert.deepEqual(ids({ channel: "mixed" }), ["4"]);
  assert.deepEqual(ids({ paid: "pending" }), ["3", "5"]);
  assert.deepEqual(ids({ type: "internship", channel: "drive", paid: "paid" }), ["2"]);
  // Paid + Pending is every row; a bad value is ignored, not a filter that empties the list.
  assert.equal(ids({ paid: "paid" }).length + ids({ paid: "pending" }).length, rows.length);
  assert.equal(ids({ type: "nonsense", channel: "x", paid: "y" }).length, rows.length);
});

test("a row with no paid state reads it from its status", () => {
  const rows = [row({ id: "a", status: "paid" }), row({ id: "b", status: "refunded" }), row({ id: "c", status: "created" })];
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ paid: "paid" }), "INV").map((r) => r.id), ["a", "b"]);
});

test("ledgerGst adds CGST, SGST and IGST over the received rows only, apart from each other, and skips exports and waivers", async () => {
  const { ledgerGst } = await import("./invoice-rows.ts");
  const rows = [
    row({ id: "raj", amountMinor: 118_000, buyer: { name: "A", state: "Rajasthan" } }),
    row({ id: "ka1", amountMinor: 118_000, buyer: { name: "B", state: "Karnataka" } }),
    row({ id: "ka2", amountMinor: 59_000, buyer: { name: "C", state: "Karnataka" } }),
    row({ id: "usd", amountMinor: 50_000, currency: "USD", buyer: { name: "D", country: "United States" } }),
    row({ id: "unpaid", status: "created", amountMinor: 118_000, buyer: { name: "E", state: "Rajasthan" } }),
    row({ id: "test", amountMinor: 118_000, buyer: { name: "F", state: "Rajasthan" } }),
    row({ id: "flag", amountMinor: 118_000, flagOnly: true, buyer: { name: "G", state: "Rajasthan" } }),
    row({ id: "free", amountMinor: 0, gateway: "free", buyer: { name: "H", state: "Rajasthan" } }),
    row({ id: "waiver", amountMinor: 0, gateway: "promo_full_waiver", buyer: { name: "I", state: "Rajasthan" } }),
  ];
  const t = ledgerGst(rows, new Set(["test"]));
  assert.deepEqual(t, { cgstMinor: 9_000, sgstMinor: 9_000, igstMinor: 27_000, totalMinor: 45_000 });
  assert.equal(t.cgstMinor + t.sgstMinor + t.igstMinor, t.totalMinor);
});
