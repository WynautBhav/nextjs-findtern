import assert from "node:assert/strict";
import { test } from "node:test";

import { adminInvoiceInput } from "./admin/invoice-print.ts";
import { adviceDocRow, collegeDocRow, employerDocRow, internDocRow, manualDocRow, manualInvoiceDoc } from "./admin/finance/documents.ts";
import type { AdminInvoiceRow } from "./admin/invoice-rows.ts";
import { seatInvoiceInput } from "./college/seat-invoice.ts";
import { employerInvoice, employerInvoiceInput, type InvoiceHire, type InvoicePayment } from "./employer-invoice.ts";
import { internInvoiceRow, ownInternInvoices, type InternPaymentRecord } from "./intern-invoice.ts";
import { invoiceBuyerOf } from "./invoice-buyer.ts";
import { payrollInvoiceHtml } from "./invoice-premium.ts";
import { payoutReceiptOf } from "./payout-receipt.ts";
import { payrollInvoiceInputOf, type ManualInvoiceRow } from "./payroll-invoice-view.ts";
import { taxInvoiceHtml, type InvoiceSeller } from "./invoice.ts";

/**
 * Invoice parity (owner, 1 Dec 2026): every invoice a customer downloads is the very document the admin opens from the
 * matching row. One builder per type, fed the same input on both sides; these tests render each type both ways.
 */
const seller: InvoiceSeller = { name: "Findtern", address: "Jaipur", gstin: "08AAAAA0000A1Z5", email: "a@b.c" };

test("employer tax invoice: the employer's Orders page and the admin row print the same document", () => {
  const hire: InvoiceHire = { proposalId: "prop1", offerDetails: { roleTitle: "Designer", startDate: "2026-11-05", months: 3, duration: "3m", monthlyAmount: 10000 }, currency: "INR", who: "Asha K", projectName: "Brand" };
  const payment: InvoicePayment = { id: "pay-1", orderId: "order_1", invoiceNumber: "021126-124", status: "paid", paidAt: new Date("2026-11-02T10:00:00+05:30"), amountMinor: 1_300_000, raw: { notes: { proposalIds: ["prop1"], paymentMode: "monthly" }, promo: { promoCode: "ACME10", discountMinor: 5_000 }, invoiceBuyer: { name: "Acme", state: "Karnataka" } } };
  const inv = employerInvoice({ payment, allPayments: [payment], legacyPaid: [], hires: new Map([[hire.proposalId, hire]]) });
  const buyer = invoiceBuyerOf(payment.raw, null);
  // The employer's page.
  const employerHtml = taxInvoiceHtml(employerInvoiceInput({ invoice: inv, payment: { orderId: payment.orderId, paymentId: "pay_x", currency: "INR", amountMinor: payment.amountMinor, paidAt: payment.paidAt }, buyer, seller }));
  // The admin row (what loadOrders builds from the same invoice and buyer).
  const row: AdminInvoiceRow = {
    id: payment.id, orderId: payment.orderId, paymentId: "pay_x", amountMinor: payment.amountMinor, currency: "INR", status: "paid", paidAt: payment.paidAt!.toISOString(), createdAt: payment.paidAt!.toISOString(),
    partyId: "e1", partyName: "Acme", partyEmail: "x@acme.in", buyer,
    displayNumber: inv.number, invoiceDescription: inv.description, invoiceLines: inv.lines, invoicePromo: inv.promo,
  };
  assert.equal(taxInvoiceHtml(adminInvoiceInput(row, "employer", seller)), employerHtml);
  assert.match(employerHtml, /021126-124/);
});

test("intern activation invoice: the intern's Settings page and the admin row print the same document", () => {
  const rec: InternPaymentRecord = {
    id: "ip1", invoiceNumber: "FT-INT/2026-27/0007", internId: "u1", orderId: "order_9", paymentId: "pay_9", gateway: "razorpay", amountMinor: 118_000, currency: "INR", status: "paid",
    paidAt: new Date("2026-11-10T05:00:00Z"), createdAt: new Date("2026-11-10T04:00:00Z"), raw: { buyer: { state: "Kerala", pincode: "682001" }, promoCode: "SAVE10", discountMinor: 20_000 },
    onboardingPayment: null, firstName: "Asha", lastName: "Rao", email: "asha@x.in", pinCode: "302001", state: "Rajasthan",
  };
  const own = ownInternInvoices([rec], "u1", seller);
  assert.equal(own.length, 1);
  assert.equal(own[0].html, taxInvoiceHtml(adminInvoiceInput(internInvoiceRow(rec), "intern", seller)));
  // The frozen address, not today's profile, decides the tax on both.
  assert.match(own[0].html, /IGST/);
});

test("intern payout receipt: the intern's Earnings page and the admin row print the same advice", () => {
  const payout = { id: "po-abc-123-4567890a", amountMinor: 1_250_000, currency: "INR", paidAt: new Date("2026-11-20T06:30:00Z"), createdAt: new Date("2026-11-19T06:30:00Z"), referenceId: "UTR123", kind: "stipend", raw: { paymentId: "pay_9" } };
  const user = payoutReceiptOf(payout, "Asha Rao", seller.name);
  const admin = payoutReceiptOf({ ...payout }, "Asha Rao", seller.name);
  assert.equal(admin.html, user.html);
  assert.equal(admin.fileName, user.fileName);
  assert.match(user.html, /UTR123/);
  assert.match(payoutReceiptOf({ ...payout, kind: "completion_bonus" }, "Asha Rao", "Findtern").html, /Completion bonus/);
});

test("employer payroll invoice: the employer's Orders page and the admin Payroll tab print the same document", () => {
  const raw = { kind: "manual_invoice", proposalId: "p1", period: { start: "2026-11-01", end: "2026-11-30" }, lines: [{ key: "salary", label: "Salary", amountMinor: 400_000 }], dueOn: "2026-12-07", issuedAt: "2026-11-30T06:00:00.000Z", invoiceBuyer: { name: "Acme Robotics Inc.", country: "United States" } };
  const row: ManualInvoiceRow = { id: "i1", invoiceNumber: "FT/2026-27/0042", status: "created", createdAt: new Date("2026-11-30T06:00:01Z"), paidAt: null, amountMinor: 400_000, raw };
  const ctx = { intern: { name: "Aarav Sharma", role: "Frontend Developer" }, seller };
  const employer = payrollInvoiceInputOf(row, ctx);
  const admin = payrollInvoiceInputOf(row, ctx);
  assert.ok(employer && admin);
  assert.equal(payrollInvoiceHtml(admin), payrollInvoiceHtml(employer));
  assert.match(payrollInvoiceHtml(admin), /FT\/2026-27\/0042/);
});

test("college seat invoice: the college's Seats page and the admin row print the same document", () => {
  const batch = { id: "b1", seats: 300, amountMinor: 300 * 94400, invoiceNumber: "061126-1", referenceId: "UTR1", paidAt: new Date("2026-11-06T05:00:00Z"), createdAt: new Date("2026-11-01") };
  const college = { name: "JKLU", gstin: "08AAAAA0000A1Z5", city: "Jaipur", state: "Rajasthan" };
  assert.equal(taxInvoiceHtml(seatInvoiceInput(batch, college, seller)), taxInvoiceHtml(seatInvoiceInput({ ...batch }, { ...college }, seller)));
  assert.match(taxInvoiceHtml(seatInvoiceInput(batch, college, seller)), /061126-1/);
});

test("Invoices & billing: the admin document is the customer's document, and the list shows the number it prints", () => {
  // Employer tax invoice: the row the list is built from, the print the employer sees.
  const hire: InvoiceHire = { proposalId: "prop1", offerDetails: { roleTitle: "Designer", startDate: "2026-11-05", months: 3, duration: "3m", monthlyAmount: 10000 }, currency: "INR", who: "Asha K", projectName: "Brand" };
  const payment: InvoicePayment = { id: "pay-1", orderId: "order_1", invoiceNumber: "021126-124", status: "paid", paidAt: new Date("2026-11-02T10:00:00+05:30"), amountMinor: 1_300_000, raw: { notes: { proposalIds: ["prop1"], paymentMode: "monthly" }, invoiceBuyer: { name: "Acme", state: "Karnataka" } } };
  const inv = employerInvoice({ payment, allPayments: [payment], legacyPaid: [], hires: new Map([[hire.proposalId, hire]]) });
  const buyer = invoiceBuyerOf(payment.raw, null);
  const row: AdminInvoiceRow = { id: payment.id, orderId: payment.orderId, paymentId: "pay_x", amountMinor: payment.amountMinor, currency: "INR", status: "paid", paidAt: payment.paidAt!.toISOString(), createdAt: payment.paidAt!.toISOString(), partyId: "e1", partyName: "Acme", partyEmail: "x@acme.in", buyer, displayNumber: inv.number, invoiceDescription: inv.description, invoiceLines: inv.lines, invoicePromo: inv.promo };
  const employerDoc = employerDocRow(row)!;
  assert.match(taxInvoiceHtml(adminInvoiceInput(row, "employer", seller)), new RegExp(employerDoc.number));

  // Intern activation invoice.
  const rec: InternPaymentRecord = { id: "ip1", invoiceNumber: "FT-INT/2026-27/0007", internId: "u1", orderId: "order_9", paymentId: "pay_9", gateway: "razorpay", amountMinor: 118_000, currency: "INR", status: "paid", paidAt: new Date("2026-11-10T05:00:00Z"), createdAt: new Date("2026-11-10T04:00:00Z"), raw: { buyer: { state: "Kerala", pincode: "682001" } }, onboardingPayment: null, firstName: "Asha", lastName: "Rao", email: "asha@x.in", pinCode: "302001", state: "Rajasthan" };
  const internDoc = internDocRow(internInvoiceRow(rec))!;
  assert.equal(ownInternInvoices([rec], "u1", seller)[0].html, taxInvoiceHtml(adminInvoiceInput(internInvoiceRow(rec), "intern", seller)));
  assert.match(ownInternInvoices([rec], "u1", seller)[0].html, new RegExp(internDoc.number.replace(/[/]/g, "\\/")));

  // College seat invoice: the list's id is the batch that holds the serial.
  const collegeRow: AdminInvoiceRow = { ...row, id: "ord1", invoiceBatchId: "b1", invoiceNumber: "061126-1", displayNumber: undefined, partyName: "JKLU", buyer: { name: "JKLU", state: "Rajasthan", gstin: "08AAAAA0000A1Z5" } };
  const collegeDoc = collegeDocRow(collegeRow)!;
  assert.equal(collegeDoc.id, "b1");
  assert.match(taxInvoiceHtml(seatInvoiceInput({ id: "b1", seats: 300, amountMinor: 300 * 94400, invoiceNumber: "061126-1", referenceId: null, paidAt: new Date("2026-11-06T05:00:00Z"), createdAt: new Date("2026-11-01") }, { name: "JKLU", gstin: "08AAAAA0000A1Z5", city: "Jaipur", state: "Rajasthan" }, seller)), new RegExp(collegeDoc.number));

  // Payroll invoice: the admin's render is byte-for-byte what the employer's Orders page prints.
  const raw = { kind: "manual_invoice", proposalId: "p1", period: { start: "2026-11-01", end: "2026-11-30" }, lines: [{ key: "salary", label: "Salary", amountMinor: 400_000 }], dueOn: "2026-12-07", issuedAt: "2026-11-30T06:00:00.000Z", invoiceBuyer: { name: "Acme Robotics Inc.", country: "United States" } };
  const manual: ManualInvoiceRow = { id: "i1", invoiceNumber: "FT/2026-27/0042", status: "created", createdAt: new Date("2026-11-30T06:00:01Z"), paidAt: null, amountMinor: 400_000, raw };
  const ctx = { intern: { name: "Aarav Sharma", role: "Frontend Developer" }, seller };
  const employerPrint = payrollInvoiceHtml(payrollInvoiceInputOf(manual, ctx)!);
  const adminDoc = manualInvoiceDoc(manual, ctx)!;
  assert.equal(adminDoc.html, employerPrint);
  assert.equal(adminDoc.number, manualDocRow(manual, "Acme Robotics Inc.")!.number);

  // Payment advice: one builder; the list's number is the document's number.
  const payout = { id: "po-abc-123-4567890a", amountMinor: 1_250_000, currency: "INR", paidAt: new Date("2026-11-20T06:30:00Z"), createdAt: new Date("2026-11-19T06:30:00Z"), referenceId: "UTR123", kind: "stipend", raw: {} };
  assert.equal(adviceDocRow(payout, "Asha Rao").number, payoutReceiptOf(payout, "Asha Rao", seller.name).number);
});

// ── the callers: both sides of each type use the one builder, and nobody builds an invoice inline ───────────────────

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));

test("no screen assembles an invoice document inline: only the shared input builders do", () => {
  const inline = walk("src").filter((f) => !f.startsWith(join("src", "lib")) && /(taxInvoiceHtml|payoutReceiptHtml|payrollInvoiceHtml)\(\{/.test(read(f)));
  assert.deepEqual(inline, [], "build the input with its shared function (employerInvoiceInput, adminInvoiceInput, payoutReceiptOf, payrollInvoiceInputOf, seatInvoiceInput)");
});

test("each invoice type is built by the same function on the user side and the admin side", () => {
  const callers: [string, string[]][] = [
    ["employerInvoiceInput(", ["src/app/employer/orders/page.tsx", "src/lib/admin/invoice-print.ts"]],
    ["adminInvoiceInput(", ["src/lib/intern-invoice.ts", "src/components/admin/invoice-actions.tsx", "src/lib/admin/billing/invoice.ts"]],
    ["payoutReceiptOf(", ["src/app/intern/earnings/page.tsx", "src/lib/admin/billing/invoice.ts"]],
    ["payrollInvoiceInputOf(", ["src/app/employer/orders/page.tsx", "src/lib/admin/payroll-load.ts"]],
    ["seatInvoiceInput(", ["src/app/college/seats/page.tsx", "src/app/admin/colleges/[id]/page.tsx", "src/lib/admin/billing/invoice.ts"]],
    // The Invoices & billing documents route renders through the same builders: loadInvoice for tax invoices and advice, the payroll builder for manual invoices.
    ["loadInvoice(", ["src/lib/admin/finance/documents-load.ts"]],
    ["manualInvoiceDoc(", ["src/lib/admin/finance/documents-load.ts"]],
    ["payrollInvoiceInputOf(", ["src/lib/admin/finance/documents.ts"]],
  ];
  for (const [builder, files] of callers) for (const f of files) assert.ok(read(f).includes(builder), `${f} must build through ${builder}`);
});
