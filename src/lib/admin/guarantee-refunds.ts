import { GUARANTEE_REFUND_LABEL, GUARANTEE_VIEWS, inGuaranteeView, type GuaranteeRefund, type GuaranteeRefundTarget, type GuaranteeView } from "../guarantee-refund.ts";
import type { CsvColumn } from "./csv.ts";

/**
 * One student on the admin "Guarantee refunds" tab. The status, dates and amount owed are `result`, from the one
 * guaranteeRefund function; the page, its tiles, the CSV and the refund route all read it, so they cannot disagree.
 */
export type GuaranteeRefundRow = {
  internId: string;
  name: string;
  email: string;
  /** Money received for the activation fee, in its own currency. */
  paid: { amountMinor: number; currency: string };
  /** The paid Razorpay payment a refund goes back through; null when there is none (marked paid, a test or manual payment). */
  target: (GuaranteeRefundTarget & { paymentRowId: string }) | null;
  result: GuaranteeRefund;
};

export const rowsInView = (rows: readonly GuaranteeRefundRow[], view: string, now: Date = new Date()) => rows.filter((r) => inGuaranteeView(r.result, view, now));

/** Each view's count and the money still owed in it, rupees and dollars apart (never one blended figure). */
export function guaranteeTotals(rows: readonly GuaranteeRefundRow[], now: Date = new Date()): Record<GuaranteeView, { count: number; inrMinor: number; usdMinor: number }> {
  const out = {} as Record<GuaranteeView, { count: number; inrMinor: number; usdMinor: number }>;
  for (const v of GUARANTEE_VIEWS) {
    const t = { count: 0, inrMinor: 0, usdMinor: 0 };
    for (const r of rowsInView(rows, v, now)) {
      t.count += 1;
      if (r.result.currency === "USD") t.usdMinor += r.result.amountMinor;
      else t.inrMinor += r.result.amountMinor;
    }
    out[v] = t;
  }
  return out;
}

const major = (minor: number) => (minor / 100).toFixed(2);

export function guaranteeRefundColumns(): CsvColumn<GuaranteeRefundRow>[] {
  return [
    { header: "Student", value: (r) => r.name },
    { header: "Email", value: (r) => r.email },
    { header: "Paid", value: (r) => major(r.paid.amountMinor) },
    { header: "Currency", value: (r) => r.result.currency },
    { header: "Window starts", value: (r) => r.result.windowStart ?? "" },
    { header: "Window ends", value: (r) => r.result.windowEnd ?? "" },
    { header: "Refund date", value: (r) => r.result.eligibleOn ?? "" },
    { header: "Status", value: (r) => GUARANTEE_REFUND_LABEL[r.result.status] },
    { header: "Reason", value: (r) => r.result.reason ?? "" },
    { header: "Refund owed", value: (r) => major(r.result.amountMinor) },
    { header: "Note", value: (r) => r.result.text },
  ];
}
