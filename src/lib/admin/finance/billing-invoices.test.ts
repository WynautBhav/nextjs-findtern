import assert from "node:assert/strict";
import { test } from "node:test";

import type { AdminInvoiceRow } from "../invoice-rows.ts";
import { billingCounts, billingRows, billingTotals, collegeBillingRow, employerBillingRow, filterBilling, internBillingRow, NO_BILLING_FILTER } from "./billing-invoices.ts";
import type { EmployerInvoiceRow } from "./employer-invoices.ts";

const emp = (key: string, o: Partial<EmployerInvoiceRow> = {}): EmployerInvoiceRow => ({
  key, state: "paid", employerId: "e1", company: "Acme Labs", fpoc: "Rohan", phone: "", email: "billing@acme.example", promoCode: null, discountMinor: 0,
  category: "hiring_fee", grossMinor: 118_000, totalMinor: 118_000, currency: "INR", gstType: "CGST+SGST", gstMinor: 18_000,
  number: `0811-${key}`, orderRowId: `row-${key}`, at: "2026-11-08T05:00:00.000Z", channel: "normal", cycle: null, ...o,
});
const adminRow = (o: Partial<AdminInvoiceRow> = {}): AdminInvoiceRow => ({
  id: "r1", orderId: "o1", amountMinor: 118_000, currency: "INR", status: "paid", paidAt: "2026-11-02T05:00:00.000Z", createdAt: "2026-11-01T05:00:00.000Z",
  partyId: "p1", partyName: "Asha Rao", partyEmail: "asha@x.example", buyer: { name: "Asha Rao", state: "Rajasthan", pincode: "302001" }, invoiceNumber: "FT-INT/2026-27/0007", ...o,
});

test("employer invoices keep their Employers › Invoices category; an unpaid offer (no invoice yet) is left out", () => {
  const paid = employerBillingRow(emp("a", { category: "ft_conversion" }))!;
  assert.equal(paid.category, "ft_conversion");
  assert.deepEqual([paid.cgstSgstMinor, paid.igstMinor, paid.toEmail, paid.doc.kind, paid.doc.id], [18_000, 0, "billing@acme.example", "invoice", "row-a"]);
  // Seven categories only: a monthly stipend invoice lists under Hiring fee + stipend.
  assert.equal(employerBillingRow(emp("s", { category: "stipend" }))!.category, "hiring_fee_stipend");
  assert.equal(employerBillingRow(emp("p", { state: "pending", number: null, orderRowId: null })), null);
  const igst = employerBillingRow(emp("i", { gstType: "IGST", gstMinor: 18_000 }))!;
  assert.deepEqual([igst.cgstSgstMinor, igst.igstMinor], [0, 18_000]);
  const payroll = employerBillingRow(emp("pr", { category: "payroll", currency: "USD", gstType: "Export, no GST", gstMinor: null, docKind: "manual", state: "pending" }))!;
  assert.deepEqual([payroll.category, payroll.export, payroll.cgstSgstMinor, payroll.igstMinor, payroll.doc.kind, payroll.status], ["payroll", true, 0, 0, "manual", "pending"]);
  assert.equal(employerBillingRow(emp("x", { email: "" }))!.toEmail, "");
});

test("candidate activation and college seat invoices: category, GST split, sent to the address on record", () => {
  const intern = internBillingRow(adminRow())!;
  assert.equal(intern.category, "activation");
  assert.equal(intern.party, "candidate");
  assert.equal(intern.toEmail, "asha@x.example");
  assert.equal(intern.cgstSgstMinor + intern.igstMinor > 0, true);
  const college = collegeBillingRow(adminRow({ id: "ord", invoiceBatchId: "b1", invoiceNumber: "061126-1", partyName: "JKLU", partyEmail: "tpo@jklu.example", buyer: { name: "JKLU", state: "Maharashtra", gstin: "27AAAAA0000A1Z5" } }))!;
  assert.deepEqual([college.category, college.party, college.toEmail, college.doc.id], ["college", "college", "tpo@jklu.example", "b1"]);
  assert.equal(collegeBillingRow(adminRow({ invoiceBatchId: null as never })), null);
  assert.equal(internBillingRow(adminRow({ partyEmail: "-" }))!.toEmail, "");
});

test("one list, newest first; every pill's count is the list it opens; totals per currency; 20+ rows", () => {
  const employer = Array.from({ length: 22 }, (_, i) =>
    emp(`k${i}`, {
      category: (["hiring_fee", "hiring_fee_stipend", "ft_conversion", "pro", "payroll"] as const)[i % 5],
      currency: i % 4 === 0 ? "USD" : "INR",
      state: i % 3 === 0 ? "pending" : "paid",
      at: `2026-11-${String(1 + i).padStart(2, "0")}T05:00:00.000Z`,
    }),
  );
  const rows = billingRows({ employer, intern: [adminRow({ id: "i1", paidAt: "2026-12-01T05:00:00.000Z" })], college: [adminRow({ id: "c1", invoiceBatchId: "b9", invoiceNumber: "C-1", paidAt: "2026-10-01T05:00:00.000Z" })] });
  assert.equal(rows.length, 24);
  assert.equal(rows[0].category, "activation");
  assert.equal(rows.at(-1)!.category, "college");
  const f = { ...NO_BILLING_FILTER, currency: "INR" as const };
  const c = billingCounts(rows, f);
  for (const k of ["hiring_fee", "payroll", "activation", "college"] as const) assert.equal(c.category[k] ?? 0, filterBilling(rows, { ...f, category: k }).length, k);
  assert.equal(c.status.paid + c.status.pending, c.status[""]);
  assert.equal(c.category[""], filterBilling(rows, f).length);
  const t = billingTotals(filterBilling(rows, { ...NO_BILLING_FILTER, currency: "USD" }));
  assert.equal(t.INR, 0);
  assert.equal(t.USD, 118_000 * employer.filter((e) => e.currency === "USD").length);
  // Dates are India days: 20:00 UTC on 2 Nov is 3 Nov in India.
  const late = billingRows({ employer: [emp("late", { at: "2026-11-02T20:00:00.000Z" })], intern: [], college: [] });
  assert.equal(filterBilling(late, { ...NO_BILLING_FILTER, from: "2026-11-03", to: "2026-11-03" }).length, 1);
  assert.equal(filterBilling(late, { ...NO_BILLING_FILTER, to: "2026-11-02" }).length, 0);
});
