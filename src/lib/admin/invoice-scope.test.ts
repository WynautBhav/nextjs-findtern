import assert from "node:assert/strict";
import { test } from "node:test";

import { filterInvoiceRows, invoiceFilters, type AdminInvoiceRow } from "./invoice-rows.ts";
import { isInvoiceRow } from "./invoice-scope.ts";
import { ledgerTotals } from "./revenue.ts";

const row = (over: Partial<AdminInvoiceRow>): AdminInvoiceRow => ({
  id: "r",
  orderId: "order",
  gateway: "razorpay",
  amountMinor: 118_000,
  currency: "INR",
  status: "paid",
  paidAt: "2026-11-10T10:00:00.000Z",
  createdAt: "2026-11-10T09:00:00.000Z",
  partyId: "e1",
  partyName: "Acme",
  partyEmail: "ops@acme.test",
  buyer: { name: "Acme" },
  ...over,
});

const orders: AdminInvoiceRow[] = [
  row({ id: "p1" }),
  row({ id: "p2", promoCode: "CAMPUS50", discountMinor: 50_000 }),
  row({ id: "p3", promoCode: "CAMPUS50", discountMinor: 40_000, paidAt: "2026-10-01T10:00:00.000Z" }),
  row({ id: "r1", status: "paid", refundedMinor: 118_000 }),
  row({ id: "r2", status: "refunded" }),
  row({ id: "r3", status: "partially_refunded", promoCode: "CAMPUS50" }),
  row({ id: "z1", gateway: "free", amountMinor: 0, promoCode: "FREE100" }),
  row({ id: "w1", gateway: "promo_full_waiver", amountMinor: 0, waivedMinor: 90_000 }),
  row({ id: "u1", status: "created", paidAt: null }),
  row({ id: "u2", status: "failed", paidAt: null }),
  row({ id: "u3", status: "cancelled", paidAt: null }),
];

test("an invoice row is money received that carries an invoice: paid or refunded, above zero, not a waiver", () => {
  assert.deepEqual(orders.filter(isInvoiceRow).map((r) => r.id), ["p1", "p2", "p3", "r1", "r2", "r3"]);
});

test("a college order is an invoice when its seat batch holds a serial", () => {
  assert.equal(isInvoiceRow(row({ invoiceBatchId: "b1" })), true);
  assert.equal(isInvoiceRow(row({ invoiceBatchId: null })), false);
  assert.equal(isInvoiceRow(row({ status: "created", invoiceBatchId: "b1" })), false);
  assert.equal(isInvoiceRow(row({ status: "refunded", invoiceBatchId: "b1" })), true);
});

test("Employer invoices = Orders' paid and refunded rows that are receipts, for any filter; the rest are listed as the difference", () => {
  for (const params of [{}, { promo: "with" }, { from: "2026-11-01" }, { code: "campus50" }, { q: "acme" }]) {
    const f = invoiceFilters(params);
    const ordersView = filterInvoiceRows(orders, f, "INV");
    const invoicesView = filterInvoiceRows(orders.filter(isInvoiceRow), f, "INV");
    const settled = ordersView.filter((r) => ["paid", "refunded", "partially_refunded"].includes(r.status));
    const noInvoice = settled.filter((r) => r.amountMinor === 0 || r.gateway === "promo_full_waiver");
    assert.equal(invoicesView.length, settled.length - noInvoice.length, JSON.stringify(params));
    assert.ok(invoicesView.every((r) => ordersView.includes(r)));
  }
  // Same collected money on both tabs: the invoice rows carry all of it.
  const all = ledgerTotals(orders);
  const inv = ledgerTotals(orders.filter(isInvoiceRow));
  assert.equal(inv.collectedMinor, all.collectedMinor);
  assert.equal(inv.collectedCount, orders.filter(isInvoiceRow).length);
  assert.equal(inv.notCollectedCount, 0);
  assert.equal(all.collectedCount, inv.collectedCount + 1); // the ₹0 free order is paid but has no invoice
});
