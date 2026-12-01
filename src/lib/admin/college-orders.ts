import { seatInvoiceState } from "../college/seat-invoice.ts";
import type { AdminInvoiceRow } from "./invoice-rows.ts";

/** What the loader reads for one college drive order (college_drive_orders + its college + the seat batch a paid order creates). */
export type CollegeOrderInput = {
  order: {
    id: string;
    collegeId: string;
    slots: number;
    amountMinor: number;
    creditMinor: number;
    status: string;
    issuedCount: number;
    redeemedCount: number;
    paidAt: Date | null;
    gatewayRef: string | null;
    createdAt: Date;
  };
  college: { name: string; gstin: string | null; city: string | null; state: string | null; tpoEmail: string | null };
  batch: { id: string; status: string; amountMinor: number; invoiceNumber: string | null; method: string | null } | null;
};

/**
 * A college drive order as one ledger row, so Orders and the invoice tab show colleges with the same columns, filters,
 * totals and CSV as employers. The amount is what the college pays (slots x fee less carried-over credit, the order's
 * "payable"); its invoice is the seat batch's GST serial (seat-invoice.ts), the same document the college downloads.
 * Pure: no DB.
 */
export function collegeOrderRow({ order, college, batch }: CollegeOrderInput): AdminInvoiceRow {
  const payable = Math.max(0, order.amountMinor - order.creditMinor);
  const serial = batch && seatInvoiceState(batch) === "serial";
  return {
    id: order.id,
    orderId: order.id,
    paymentId: order.gatewayRef,
    gateway: batch?.method ?? null,
    amountMinor: payable,
    currency: "INR",
    // The ledger calls an open checkout "created".
    status: order.status === "pending" ? "created" : order.status,
    paidAt: order.paidAt ? order.paidAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
    partyId: order.collegeId,
    partyName: college.name,
    partyEmail: college.tpoEmail || "-",
    invoiceNumber: serial ? batch.invoiceNumber : null,
    invoiceBatchId: serial ? batch.id : null,
    seats: order.slots,
    seatsUsed: order.redeemedCount,
    creditMinor: order.creditMinor,
    buyer: { name: college.name, email: college.tpoEmail, gstin: college.gstin, city: college.city, state: college.state, country: "India" },
  };
}
