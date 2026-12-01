import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "./csv.ts";
import { invoiceCsvColumns } from "./invoice-csv.ts";
import type { AdminInvoiceRow } from "./invoice-rows.ts";

const row = (over: Partial<AdminInvoiceRow>): AdminInvoiceRow => ({
  id: "abcdef12-0000",
  orderId: "order_1",
  paymentId: "pay_1",
  gateway: "razorpay",
  amountMinor: 11_800,
  currency: "INR",
  status: "paid",
  paidAt: "2026-11-16T19:00:00.000Z", // 17 Nov 00:30 IST
  createdAt: "2026-11-16T18:00:00.000Z",
  partyId: "e1",
  partyName: "Acme",
  partyEmail: "ops@acme.test",
  buyer: { name: "Acme", state: "Karnataka" },
  ...over,
});
const cells = (csv: string) => csv.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean).map((l) => l.split(","));

test("the order export has refund, net and review columns, money in rupees with two decimals", () => {
  const csv = toCsv([row({ refundedMinor: 2_950, needsReview: true, reviewReasons: ["A second payment came in for this order: refund the extra"] })], invoiceCsvColumns("employer"));
  const [head, body] = cells(csv.replace(/"[^"]*"/g, (m) => m.replace(/,/g, ";")));
  const at = (h: string) => body[head.indexOf(h)];
  assert.equal(at("Amount"), "118.00");
  assert.equal(at("Refunded"), "29.50");
  assert.equal(at("Net of refunds"), "88.50");
  assert.equal(at("Needs review"), "yes");
  assert.match(at("Review reasons"), /second payment/);
});

test("dates are India time", () => {
  const [head, body] = cells(toCsv([row({})], invoiceCsvColumns("employer")));
  assert.equal(body[head.indexOf("Paid at (IST)")], "2026-11-17 00:30:00");
});

test("a company name that is a formula is neutralised", () => {
  const csv = toCsv([row({ partyName: '=HYPERLINK("http://evil","x")', partyEmail: "+91@x.test" })], invoiceCsvColumns("employer"));
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil"",""x""\)"/);
  assert.match(csv, /,'\+91@x\.test,/);
});

test("USD rows carry no GST and print dollars", () => {
  const [head, body] = cells(toCsv([row({ currency: "USD", amountMinor: 35_000, buyer: { name: "Acme", country: "United States" } })], invoiceCsvColumns("employer")));
  assert.equal(body[head.indexOf("Amount")], "350.00");
  assert.equal(body[head.indexOf("GST Amount (18%)")], "0.00");
});

test("the intern ledger keeps its own columns (no Interns column)", () => {
  const head = cells(toCsv([row({})], invoiceCsvColumns("intern")))[0];
  assert.ok(!head.includes("Interns"));
  assert.ok(head.includes("Refunded"));
});

const headOf = (kind: Parameters<typeof invoiceCsvColumns>[0], layout?: Parameters<typeof invoiceCsvColumns>[1]) => cells(toCsv([row({})], invoiceCsvColumns(kind, layout)))[0];

test("the Orders export starts with the old tab's headers in the old order, new columns after", () => {
  assert.deepEqual(headOf("employer", "orders").slice(0, 13), [
    "Order ID", "Employer Name", "Employer Email", "Intern Name", "Amount", "Currency", "Status", "Payment Method",
    "Base Amount (Pre-GST)", "GST Amount (18%)", "Total (Incl. GST)", "Order Date", "Paid Date",
  ]);
  assert.ok(headOf("employer", "orders").includes("Invoice number"));
  assert.deepEqual(headOf("college", "orders").slice(0, 4), ["Order ID", "College Name", "College Email", "Students"]);
});

test("the Intern invoices export starts with the old tab's headers in the old order, college and new columns after", () => {
  const head = headOf("intern", "invoices");
  assert.deepEqual(head.slice(0, 9), ["Invoice Number", "Intern Name", "Email", "Amount", "GST", "Discount", "Promo Code", "Status", "Date"]);
  assert.deepEqual(head.slice(9, 11), ["College", "Paid by"]);
});

test("the Employer invoices export mirrors it with Company and Intern", () => {
  assert.deepEqual(headOf("employer", "invoices").slice(0, 10), ["Invoice Number", "Company", "Email", "Intern", "Amount", "GST", "Discount", "Promo Code", "Status", "Date"]);
  assert.deepEqual(headOf("college", "invoices").slice(0, 5), ["Invoice Number", "College", "Email", "Students", "Amount"]);
});

test("invoice-layout cells: GST is the part of the amount, Date is the paid day in India, college and paid-by print as words", () => {
  const body = cells(toCsv([row({ paidAt: "2026-11-16T19:00:00.000Z", promoCode: "CAMPUS50", discountMinor: 5_000, collegeName: "JKLU", paidBy: "college", invoiceNumber: "021126-124" })], invoiceCsvColumns("intern", "invoices")))[1];
  const head = headOf("intern", "invoices");
  const at = (h: string) => body[head.indexOf(h)];
  assert.equal(at("Invoice Number"), "021126-124");
  assert.equal(at("Amount"), "118.00");
  assert.equal(at("GST"), "18.00");
  assert.equal(at("Discount"), "50.00");
  assert.equal(at("Date"), "2026-11-17");
  assert.equal(at("College"), "JKLU");
  assert.equal(at("Paid by"), "College");
});

test("college order cells: seats, and the invoice serial", () => {
  const body = cells(toCsv([row({ seats: 100, seatsUsed: 40, invoiceNumber: "021126-124", partyName: "JKLU" })], invoiceCsvColumns("college", "orders")))[1];
  const head = headOf("college", "orders");
  assert.equal(body[head.indexOf("Students")], "100");
  assert.equal(body[head.indexOf("Invoice number")], "021126-124");
});

test("the Intern invoices export splits GST into CGST, SGST and IGST by the buyer's state", () => {
  const at = (r: Partial<AdminInvoiceRow>, h: string) => {
    const [head, body] = cells(toCsv([row(r)], invoiceCsvColumns("intern", "invoices")));
    return body[head.indexOf(h)];
  };
  const raj = { buyer: { name: "A", state: "Rajasthan", pincode: "302001" } };
  assert.deepEqual(["CGST", "SGST", "IGST"].map((h) => at(raj, h)), ["9.00", "9.00", "0.00"]);
  const kar = { buyer: { name: "A", state: "Karnataka", pincode: "560001" } };
  assert.deepEqual(["CGST", "SGST", "IGST"].map((h) => at(kar, h)), ["0.00", "0.00", "18.00"]);
  // no address on file: IGST, and the row is flagged
  const none = { buyer: { name: "A" } };
  assert.deepEqual(["CGST", "SGST", "IGST"].map((h) => at(none, h)), ["0.00", "0.00", "18.00"]);
  assert.equal(at(none, "Address missing"), "yes");
  assert.equal(at(raj, "Address missing"), "");
  // the parts always add up to the GST column
  for (const r of [raj, kar, none]) assert.equal((Number(at(r, "CGST")) + Number(at(r, "SGST")) + Number(at(r, "IGST"))).toFixed(2), at(r, "GST"));
  // a dollar fee carries no GST at all
  assert.deepEqual(["CGST", "SGST", "IGST"].map((h) => at({ currency: "USD", buyer: { name: "A", country: "United States" } }, h)), ["0.00", "0.00", "0.00"]);
});

// ── wave 2: the shared GST split, the promo audit and the type / channel columns on every export ──

const at = (r: Partial<AdminInvoiceRow>, kind: Parameters<typeof invoiceCsvColumns>[0], layout: Parameters<typeof invoiceCsvColumns>[1], h: string) => {
  const [head, body] = cells(toCsv([row(r)], invoiceCsvColumns(kind, layout)));
  assert.ok(head.includes(h), `${kind}/${layout ?? "default"} has a "${h}" column`);
  return body[head.indexOf(h)];
};

test("every export splits GST per row: Rajasthan is CGST + SGST, another state IGST, USD is Export", () => {
  for (const [kind, layout] of [["employer", "orders"], ["employer", "invoices"], ["college", "orders"], ["college", "invoices"], ["intern", "invoices"]] as const) {
    const raj = { buyer: { name: "A", state: "Rajasthan" }, amountMinor: 118_000 };
    assert.deepEqual([at(raj, kind, layout, "CGST"), at(raj, kind, layout, "SGST"), at(raj, kind, layout, "IGST"), at(raj, kind, layout, "Total GST"), at(raj, kind, layout, "GST type")], ["90.00", "90.00", "0.00", "180.00", "CGST + SGST"]);
    const ka = { buyer: { name: "A", state: "Karnataka" }, amountMinor: 118_000 };
    assert.deepEqual([at(ka, kind, layout, "CGST"), at(ka, kind, layout, "IGST"), at(ka, kind, layout, "GST type")], ["0.00", "180.00", "IGST"]);
    const usd = { currency: "USD", buyer: { name: "A", country: "United States" }, amountMinor: 35_000 };
    assert.deepEqual([at(usd, kind, layout, "Total GST"), at(usd, kind, layout, "GST type")], ["0.00", "Export"]);
  }
});

test("every export carries the promo audit: code applied, discount percent, discount, net payable", () => {
  const promo = { promoCode: "SAVE10", discountMinor: 20_000, amountMinor: 180_000, promoTerms: { type: "percentage", value: 10, collegeId: null } };
  for (const [kind, layout] of [["employer", "orders"], ["employer", "invoices"], ["intern", "invoices"]] as const) {
    assert.equal(at(promo, kind, layout, "Code applied"), "SAVE10");
    assert.equal(at(promo, kind, layout, "Discount %"), "10");
    assert.equal(at(promo, kind, layout, "Discount"), "200.00");
    assert.equal(at(promo, kind, layout, "Net payable"), "1800.00");
  }
  assert.equal(at({ promoCode: "JKLU", collegePromo: true }, "intern", "invoices", "Code applied"), "College code: JKLU");
  assert.equal(at({ promoCode: "OLD", discountMinor: 0 }, "employer", "orders", "Discount %"), "", "a legacy code with no recorded discount has no percent");
});

test("employer exports carry type, channel and paid state; the old columns keep their positions", () => {
  const r = { kind: "Full-time", channel: "Drive", paidState: "Paid" } as const;
  assert.deepEqual([at(r, "employer", "orders", "Type"), at(r, "employer", "orders", "Channel"), at(r, "employer", "orders", "Paid state")], ["Full-time", "Drive", "Paid"]);
  assert.equal(at({ kind: "Pro subscription", channel: null }, "employer", "invoices", "Channel"), "");
  assert.ok(!headOf("intern", "invoices").includes("Channel"));
  assert.deepEqual(headOf("employer", "orders").slice(0, 3), ["Order ID", "Employer Name", "Employer Email"]);
});
