import { addMoney, NO_MONEY, type Money } from "./billing/currency.ts";
import { addGst, gstOf, NO_GST, type GstTotals, type RowBuyer } from "./gst-split.ts";
import type { GstSplit } from "../gst.ts";
import type { MoneyRow, RefundRow } from "./receivables.ts";

/**
 * The money report's totals with rupees and dollars apart (owner, 1 Dec 2026: never one blended figure). The rows keep
 * their own amount and currency; these read them. `computeReceivables` still carries its per-row INR value for ordering
 * only: nothing on screen or in a file shows a number summed across currencies. Pure: no DB, no React.
 */

type Row = Pick<MoneyRow, "status" | "source" | "amountMinor" | "currency">;

const sumOf = (rows: readonly Row[], statuses: readonly MoneyRow["status"][]): Money =>
  rows.filter((r) => statuses.includes(r.status)).reduce((m, r) => addMoney(m, r.amountMinor, r.currency), NO_MONEY);

/** The report tiles: received, still to collect, unpaid-fee prospects, paid out and owed, each per currency. */
export function moneyTotalsSplit(receivables: readonly Row[], payables: readonly Row[]) {
  return {
    received: sumOf(receivables, ["received"]),
    due: sumOf(receivables, ["due", "upcoming"]),
    prospect: sumOf(receivables, ["unpaid"]),
    paidOut: sumOf(payables, ["paid"]),
    owed: sumOf(payables, ["pending", "upcoming"]),
  };
}

/** Received split by who paid; the three parts add up to `moneyTotalsSplit(rows).received`, per currency. */
export function receivedBySourceSplit(rows: readonly Row[]): { employer: Money; intern: Money; college: Money } {
  const by = (source: MoneyRow["source"]) => rows.filter((r) => r.source === source).reduce((m, r) => (r.status === "received" ? addMoney(m, r.amountMinor, r.currency) : m), NO_MONEY);
  return { employer: by("company"), intern: by("candidate"), college: by("college") };
}

/** Refunded and net received per currency; the GST inside refunds is rupees only (a dollar refund is an export). */
export function refundTotalsSplit(refunds: readonly Pick<RefundRow, "amountMinor" | "currency" | "gstInrMinor">[], received: Money): { refunded: Money; net: Money; gstMinor: number } {
  const refunded = refunds.reduce((m, r) => addMoney(m, r.amountMinor, r.currency), NO_MONEY);
  return { refunded, net: { inr: received.inr - refunded.inr, usd: received.usd - refunded.usd }, gstMinor: refunds.reduce((s, r) => s + r.gstInrMinor, 0) };
}

/** Rows in one status per currency, e.g. the part of "due" whose date has passed. */
export const sumRowsSplit = sumOf;

/** A money row with the GST inside it, set for received rows only. */
export type MoneyRowWithGst<R> = R & { gst?: GstSplit };

/**
 * The GST inside every RECEIVED row, split by that payment's own buyer (`buyerOf` gets the row id: `order:<id>`,
 * `fee:<id>`, `college_batch:<id>`). A row whose buyer is not found is split as an unknown state (IGST). Other rows
 * carry none: money not received has no tax yet.
 */
export function withGst<R extends Pick<MoneyRow, "id" | "status" | "amountMinor" | "currency">>(rows: readonly R[], buyerOf: (rowId: string) => RowBuyer | undefined): MoneyRowWithGst<R>[] {
  return rows.map((r) => (r.status === "received" ? { ...r, gst: gstOf(r.amountMinor, r.currency, buyerOf(r.id) ?? {}) } : r));
}

/** CGST, SGST, IGST and the total over the rows that carry a split (exports add nothing). */
export function gstTotalsOfRows(rows: readonly { gst?: GstSplit }[]): GstTotals {
  return rows.reduce((t, r) => (r.gst ? addGst(t, r.gst) : t), NO_GST);
}
