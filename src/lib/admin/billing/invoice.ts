import { eq } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { taxInvoiceHtml } from "@/lib/invoice";
import { payoutReceiptHtml, payoutReceiptNumber } from "@/lib/payout-receipt";
import { seatInvoiceInput, seatInvoiceState } from "@/lib/college/seat-invoice";
import { adminInvoiceInput } from "@/lib/admin/invoice-print";
import { hasTaxInvoice } from "@/lib/admin/invoice-rows";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";

import type { InvoiceKind } from "./types";

export type InvoiceDoc = { html: string; fileName: string; number: string };

/**
 * The invoice a record opens, built by the SAME code the person or company sees: the intern ledger row + `adminInvoiceInput`
 * (also what the intern's own page prints), the employer Orders row, the college seat-batch input, and the stipend payment
 * advice. Null when there is none (unpaid, nothing charged, no number issued): the list says why instead of offering it.
 *
 * shortcut: the intern and employer ledgers are loaded whole to find one row (the same load their pages do), upgrade to a
 * by-id query if an invoice click gets slow.
 */
export async function loadInvoice(kind: InvoiceKind, id: string): Promise<InvoiceDoc | null> {
  const seller = getInvoiceSeller();
  const db = getDb();
  if (kind === "intern") {
    const row = (await loadInternInvoices()).find((r) => r.id === id);
    if (!row || !hasTaxInvoice(row)) return null;
    return { html: taxInvoiceHtml(adminInvoiceInput(row, "intern", seller)), fileName: `Invoice-${row.orderId.slice(-8).toUpperCase()}.pdf`, number: row.invoiceNumber ?? row.orderId };
  }
  if (kind === "employer") {
    const row = (await loadOrders()).rows.find((r) => r.id === id);
    if (!row || !hasTaxInvoice(row)) return null;
    return { html: taxInvoiceHtml(adminInvoiceInput(row, "employer", seller)), fileName: `Invoice-${row.orderId.slice(-8).toUpperCase()}.pdf`, number: row.displayNumber ?? row.invoiceNumber ?? row.orderId };
  }
  if (kind === "college") {
    const [row] = await db
      .select({ batch: schema.collegeSeatBatches, name: schema.colleges.name, gstin: schema.colleges.gstin, city: schema.colleges.city, state: schema.colleges.state })
      .from(schema.collegeSeatBatches)
      .innerJoin(schema.colleges, eq(schema.colleges.id, schema.collegeSeatBatches.collegeId))
      .where(eq(schema.collegeSeatBatches.id, id))
      .limit(1);
    if (!row || seatInvoiceState(row.batch) !== "serial") return null;
    return { html: taxInvoiceHtml(seatInvoiceInput(row.batch, { name: row.name, gstin: row.gstin, city: row.city, state: row.state }, seller)), fileName: `Invoice-${row.batch.invoiceNumber}.pdf`, number: row.batch.invoiceNumber ?? "" };
  }
  const [row] = await db
    .select({ p: schema.internPayouts, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(schema.internPayouts)
    .leftJoin(schema.users, eq(schema.users.id, schema.internPayouts.internId))
    .where(eq(schema.internPayouts.id, id))
    .limit(1);
  if (!row || row.p.status !== "paid") return null;
  const raw = (row.p.raw ?? {}) as { paymentId?: unknown };
  const html = payoutReceiptHtml({
    id: row.p.id,
    internName: `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() || "Candidate",
    amountMinor: row.p.amountMinor,
    currency: row.p.currency,
    paidAt: row.p.paidAt ?? row.p.createdAt ?? new Date(),
    referenceId: row.p.referenceId,
    paymentId: typeof raw.paymentId === "string" ? raw.paymentId : null,
    label: row.p.kind === "completion_bonus" ? "Completion bonus" : "Stipend",
    sellerName: seller.name,
  });
  return { html, fileName: `${payoutReceiptNumber(row.p.id)}.pdf`, number: payoutReceiptNumber(row.p.id) };
}
