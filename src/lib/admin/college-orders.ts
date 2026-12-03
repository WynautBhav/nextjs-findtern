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
  college: { name: string; gstin: string | null; city: string | null; state: string | null; tpoEmail: string | null; tpoPhone?: string | null };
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
    partyPhone: college.tpoPhone ?? null,
    invoiceNumber: serial ? batch.invoiceNumber : null,
    invoiceBatchId: serial ? batch.id : null,
    seats: order.slots,
    seatsUsed: order.redeemedCount,
    creditMinor: order.creditMinor,
    buyer: { name: college.name, email: college.tpoEmail, gstin: college.gstin, city: college.city, state: college.state, country: "India" },
  };
}

/** A seat batch as the loader reads it (college_seat_batches): the money record for college seats. */
export type CollegeBatchInput = {
  id: string;
  collegeId: string;
  seats: number;
  amountMinor: number;
  status: string; // pending | paid | void
  method: string | null;
  referenceId: string | null;
  invoiceNumber: string | null;
  paidAt: Date | null;
  driveOrderId: string | null;
  createdAt: Date;
};

const BATCH_STATUS: Record<string, string> = { pending: "created", paid: "paid", void: "cancelled" };

/**
 * Every college order for the ledgers: each seat batch is one order (it is what Billing, Transactions and revenue
 * count), carrying its drive order when it backs one; a drive order with no batch yet (an open checkout) is an order
 * too. So no order shows twice and the paid total is exactly the paid seat batches. Pure: no DB.
 */
export function collegeLedgerRows({ batches, orders, college }: {
  batches: CollegeBatchInput[];
  orders: CollegeOrderInput["order"][];
  college: (collegeId: string) => CollegeOrderInput["college"] | undefined;
}): AdminInvoiceRow[] {
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const batched = new Set(batches.map((b) => b.driveOrderId).filter((id): id is string => Boolean(id)));
  const rows: AdminInvoiceRow[] = [];
  for (const b of batches) {
    const c = college(b.collegeId);
    if (!c) continue;
    const order = b.driveOrderId ? orderById.get(b.driveOrderId) : undefined;
    const serial = seatInvoiceState(b) === "serial";
    rows.push({
      id: b.id,
      orderId: order?.id ?? b.id,
      paymentId: b.referenceId ?? order?.gatewayRef ?? null,
      gateway: b.method,
      amountMinor: b.amountMinor,
      currency: "INR",
      status: BATCH_STATUS[b.status] ?? b.status,
      paidAt: b.paidAt ? b.paidAt.toISOString() : null,
      createdAt: b.createdAt.toISOString(),
      partyId: b.collegeId,
      partyName: c.name,
      partyEmail: c.tpoEmail || "-",
      partyPhone: c.tpoPhone ?? null,
      invoiceNumber: serial ? b.invoiceNumber : null,
      invoiceBatchId: serial ? b.id : null,
      seats: b.seats,
      seatsUsed: order?.redeemedCount ?? 0,
      creditMinor: order?.creditMinor ?? 0,
      buyer: { name: c.name, email: c.tpoEmail, gstin: c.gstin, city: c.city, state: c.state, country: "India" },
    });
  }
  for (const o of orders) {
    if (batched.has(o.id)) continue;
    const c = college(o.collegeId);
    if (c) rows.push(collegeOrderRow({ order: o, college: c, batch: null }));
  }
  return rows.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

export type CollegeMoneySummary = { paidMinor: number; pendingMinor: number; seatsBought: number; seatsIssued: number; seatsRedeemed: number };

/**
 * One college's money with Findtern, INR paise, from the very rows `collegeLedgerRows` builds (so it matches Billing,
 * Transactions and Orders): paid = its paid seat batches, pending = batches and open orders not yet paid, seats bought =
 * seats on the paid batches, issued / redeemed = codes on its drive orders. Pure: no DB.
 */
export function collegeMoneySummary({ batches, orders, collegeId, college }: {
  batches: CollegeBatchInput[];
  orders: CollegeOrderInput["order"][];
  collegeId: string;
  college: CollegeOrderInput["college"];
}): CollegeMoneySummary {
  const mineOrders = orders.filter((o) => o.collegeId === collegeId);
  const rows = collegeLedgerRows({ batches: batches.filter((b) => b.collegeId === collegeId), orders: mineOrders, college: () => college });
  const paid = rows.filter((r) => r.status === "paid");
  return {
    paidMinor: paid.reduce((s, r) => s + r.amountMinor, 0),
    pendingMinor: rows.filter((r) => r.status === "created").reduce((s, r) => s + r.amountMinor, 0),
    seatsBought: paid.reduce((s, r) => s + (r.seats ?? 0), 0),
    seatsIssued: mineOrders.reduce((s, o) => s + o.issuedCount, 0),
    seatsRedeemed: mineOrders.reduce((s, o) => s + o.redeemedCount, 0),
  };
}
