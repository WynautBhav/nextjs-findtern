import assert from "node:assert/strict";
import { test } from "node:test";

import { collegeLedgerRows, collegeMoneySummary, collegeOrderRow, type CollegeOrderInput } from "./college-orders.ts";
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
  assert.deepEqual(t.collected, { inr: 80_000_00 + 40_000_00 + 0 + 80_000_00, usd: 0 });
  assert.equal(rows.filter(isInvoiceRow).length, 3);
  assert.deepEqual(filterInvoiceRows(rows, invoiceFilters({ status: "refunded" }), "FT-COL").map((r) => r.id), ["d"]);
  assert.equal(filterInvoiceRows(rows, invoiceFilters({ q: "tpo@jklu" }), "FT-COL").length, rows.length); // the college's contact email is searched like any party email
});

test("college orders = every seat batch (with its drive order) + drive orders that have no batch yet; never twice", () => {
  const b = (id: string, status: string, amountMinor: number, driveOrderId: string | null = null, seats = 10) => ({
    id, collegeId: "col-1", seats, amountMinor, status, method: "bank", referenceId: null, invoiceNumber: status === "paid" ? `INV-${id}` : null,
    paidAt: status === "paid" ? new Date("2026-11-13T09:50:00Z") : null, driveOrderId, createdAt: new Date("2026-11-13T09:50:00Z"),
  });
  const batches = [b("b1", "paid", 240_000_00, null, 300), b("b2", "pending", 80_000_00, null, 100), b("b3", "paid", 40_000_00, "ord-2", 50), b("b4", "void", 8_000_00)];
  const orders = [input({ id: "ord-2", status: "paid", slots: 50, amountMinor: 40_000_00, redeemedCount: 7 }).order, input({ id: "ord-3", status: "pending" }).order];
  const rows = collegeLedgerRows({ batches, orders, college: () => college });
  assert.deepEqual(rows.map((r) => r.id).sort(), ["b1", "b2", "b3", "b4", "ord-3"]);
  // The drive order backed by b3 shows once, as b3, with its seats used.
  assert.equal(rows.find((r) => r.id === "b3")?.orderId, "ord-2");
  assert.equal(rows.find((r) => r.id === "b3")?.seatsUsed, 7);
  // Statuses in ledger words; paid total = the paid seat batches (what Transactions counts).
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.status])), { b1: "paid", b2: "created", b3: "paid", b4: "cancelled", "ord-3": "created" });
  const paid = rows.filter((r) => r.status === "paid").reduce((s, r) => s + r.amountMinor, 0);
  assert.equal(paid, batches.filter((x) => x.status === "paid").reduce((s, x) => s + x.amountMinor, 0));
  assert.equal(rows.find((r) => r.id === "b1")?.invoiceNumber, "INV-b1");
});

test("college money summary: paid, pending, seats and codes come from the same rows as the ledger and add up", () => {
  const b = (id: string, collegeId: string, status: string, amountMinor: number, driveOrderId: string | null, seats = 10) => ({
    id, collegeId, seats, amountMinor, status, method: "bank", referenceId: null, invoiceNumber: null, paidAt: status === "paid" ? new Date("2026-11-03T05:00:00Z") : null, driveOrderId, createdAt: new Date("2026-11-02T05:00:00Z"),
  });
  const o = (id: string, collegeId: string, over: Partial<CollegeOrderInput["order"]>) => ({ ...input({ id, collegeId, ...over }).order });
  const batches = [
    b("b1", "col-1", "paid", 240_000_00, null, 300),
    b("b2", "col-1", "pending", 80_000_00, null, 100),
    b("b3", "col-1", "paid", 40_000_00, "ord-2", 50),
    b("b4", "col-1", "void", 8_000_00, null, 10),
    b("b5", "col-2", "paid", 9_440_00, "ord-4", 10),
  ];
  const orders = [
    o("ord-2", "col-1", { status: "paid", slots: 50, amountMinor: 40_000_00, issuedCount: 40, redeemedCount: 7 }),
    o("ord-3", "col-1", { status: "pending", slots: 100, amountMinor: 80_000_00, creditMinor: 5_000_00 }),
    o("ord-4", "col-2", { status: "paid", slots: 10, amountMinor: 9_440_00, issuedCount: 10, redeemedCount: 10 }),
  ];
  const s1 = collegeMoneySummary({ batches, orders, collegeId: "col-1", college });
  assert.equal(s1.paidMinor, 280_000_00, "paid seat batches only (b1 + b3), void and pending excluded");
  assert.equal(s1.pendingMinor, 80_000_00 + 75_000_00, "pending batch b2 + the open order's payable (amount less credit)");
  assert.equal(s1.seatsBought, 350, "seats of paid batches");
  assert.equal(s1.seatsIssued, 40);
  assert.equal(s1.seatsRedeemed, 7);
  // Another college's rows never leak in, and the colleges sum to the ledger's paid total.
  const s2 = collegeMoneySummary({ batches, orders, collegeId: "col-2", college });
  assert.equal(s2.paidMinor, 9_440_00);
  const ledgerPaid = collegeLedgerRows({ batches, orders, college: () => college }).filter((r) => r.status === "paid").reduce((s, r) => s + r.amountMinor, 0);
  assert.equal(s1.paidMinor + s2.paidMinor, ledgerPaid);
  assert.deepEqual(collegeMoneySummary({ batches, orders, collegeId: "nobody", college }), { paidMinor: 0, pendingMinor: 0, seatsBought: 0, seatsIssued: 0, seatsRedeemed: 0 });
});
