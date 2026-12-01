import assert from "node:assert/strict";
import { test } from "node:test";

import { collegeOrderRow, type CollegeOrderInput } from "./college-orders.ts";
import { isInvoiceRow } from "./invoice-scope.ts";
import { displayInvoiceNumber, filterInvoiceRows, invoiceFilters } from "./invoice-rows.ts";
import { ledgerTotals } from "./revenue.ts";

const college = { name: "JK Lakshmipat University", gstin: null, city: "Jaipur", state: "Rajasthan", tpoEmail: "tpo@jklu.test" };
const input = (over: Partial<CollegeOrderInput["order"]> = {}, batch: CollegeOrderInput["batch"] = null): CollegeOrderInput => ({
  order: {
    id: "ord-1",
    collegeId: "col-1",
    slots: 100,
    amountMinor: 80_000_00,
    creditMinor: 0,
    status: "pending",
    issuedCount: 0,
    redeemedCount: 0,
    paidAt: null,
    gatewayRef: null,
    createdAt: new Date("2026-11-01T05:00:00Z"),
    ...over,
  },
  college,
  batch,
});
const paidBatch = (over: Partial<NonNullable<CollegeOrderInput["batch"]>> = {}) => ({ id: "batch-1", status: "paid", amountMinor: 80_000_00, invoiceNumber: "021126-124", method: "bank", ...over });

test("a pending order is an unpaid checkout: status 'created', no invoice, no paid date", () => {
  const r = collegeOrderRow(input());
  assert.equal(r.status, "created");
  assert.equal(r.paidAt, null);
  assert.equal(r.invoiceBatchId, null);
  assert.equal(r.partyName, "JK Lakshmipat University");
  assert.equal(r.partyEmail, "tpo@jklu.test");
  assert.equal(r.seats, 100);
  assert.equal(isInvoiceRow(r), false);
});

test("a paid order carries its batch's serial, the payment reference and the amount after credit", () => {
  const r = collegeOrderRow(input({ status: "paid", paidAt: new Date("2026-11-02T05:00:00Z"), gatewayRef: "UTR123", creditMinor: 10_000_00, redeemedCount: 40 }, paidBatch({ amountMinor: 70_000_00 })));
  assert.equal(r.status, "paid");
  assert.equal(r.amountMinor, 70_000_00);
  assert.equal(r.creditMinor, 10_000_00);
  assert.equal(r.paymentId, "UTR123");
  assert.equal(r.gateway, "bank");
  assert.equal(r.invoiceBatchId, "batch-1");
  assert.equal(displayInvoiceNumber(r, "FT-COL"), "021126-124");
  assert.equal(r.seatsUsed, 40);
  assert.equal(isInvoiceRow(r), true);
});

test("credit that covers the whole order leaves no serial and so no invoice, but the order is still paid", () => {
  const r = collegeOrderRow(input({ status: "paid", paidAt: new Date("2026-11-02T05:00:00Z"), creditMinor: 80_000_00 }, paidBatch({ amountMinor: 0, invoiceNumber: null })));
  assert.equal(r.amountMinor, 0);
  assert.equal(r.invoiceBatchId, null);
  assert.equal(isInvoiceRow(r), false);
});

test("the ledger counts add up across a mix of orders: paid + pending + failed = all, invoices = paid with a serial", () => {
  const rows = [
    collegeOrderRow(input({ id: "a", status: "paid", paidAt: new Date("2026-11-02T05:00:00Z") }, paidBatch({ id: "ba" }))),
    collegeOrderRow(input({ id: "b", status: "paid", paidAt: new Date("2026-11-03T05:00:00Z"), amountMinor: 40_000_00, slots: 50 }, paidBatch({ id: "bb", amountMinor: 40_000_00, invoiceNumber: "031126-125" }))),
    collegeOrderRow(input({ id: "c", status: "paid", paidAt: new Date("2026-11-04T05:00:00Z"), creditMinor: 80_000_00 }, paidBatch({ id: "bc", amountMinor: 0, invoiceNumber: null }))),
    collegeOrderRow(input({ id: "d", status: "refunded", paidAt: new Date("2026-11-05T05:00:00Z") }, paidBatch({ id: "bd", invoiceNumber: "051126-126" }))),
    collegeOrderRow(input({ id: "e" })),
    collegeOrderRow(input({ id: "f", status: "failed" })),
  ];
  const t = ledgerTotals(rows);
  assert.equal(t.collectedCount, 4);
  assert.equal(t.notCollectedCount, 2);
  assert.equal(t.collectedCount + t.notCollectedCount, rows.length);
  assert.equal(t.collectedMinor, 80_000_00 + 40_000_00 + 0 + 80_000_00);
  assert.equal(rows.filter(isInvoiceRow).length, 3);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "refunded" }), "FT-COL").map((r) => r.id), ["d"]);
  assert.equal(filterInvoiceRows(rows, invoiceFilters({ q: "tpo@jklu" }), "FT-COL").length, rows.length); // the college's contact email is searched like any party email
});
