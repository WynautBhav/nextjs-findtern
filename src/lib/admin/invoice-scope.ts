import { isSettledStatus } from "../refund-accounting.ts";
import type { AdminInvoiceRow } from "./invoice-rows.ts";
import { isReceipt } from "./revenue.ts";

/**
 * The rows the "Employer invoices" tab lists: money received that carries an invoice. Paid or refunded (a refund is a
 * contra record on a paid order), above zero, and not a complimentary waiver: the revenue layer's `isReceipt`. A college
 * order has one when its seat batch holds an invoice serial. Unpaid, failed and cancelled checkouts stay on Orders.
 */
export const isInvoiceRow = (r: Pick<AdminInvoiceRow, "status" | "amountMinor" | "gateway" | "invoiceBatchId">): boolean =>
  isSettledStatus(r.status) && (r.invoiceBatchId !== undefined ? Boolean(r.invoiceBatchId) : isReceipt(r));
