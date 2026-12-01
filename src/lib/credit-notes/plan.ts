import { gstOf, type RowBuyer } from "../admin/gst-split.ts";
import type { GstSplit } from "../gst.ts";
import { formatInvoiceNumber } from "../invoice.ts";
import { isSettledStatus } from "../refund-accounting.ts";

/**
 * Credit notes (GST). Pure: no DB, no React. A credit note reverses part or all of one issued invoice, so its GST split
 * uses the ORIGINAL invoice's buyer (Rajasthan: CGST + SGST, another state: IGST, a dollar buyer: none), and the credit
 * notes against one invoice add up to at most what the invoice charged.
 */

export const CREDIT_NOTE_KINDS = ["employer_payment", "intern_payment", "college_seat_batch"] as const;
export type CreditNoteKind = (typeof CREDIT_NOTE_KINDS)[number];
export type PartyType = "employer" | "intern" | "college";
/** Who the invoice was billed to; never taken from the request. */
export const PARTY_OF: Record<CreditNoteKind, PartyType> = { employer_payment: "employer", intern_payment: "intern", college_seat_batch: "college" };

export const REASON_CODES = ["refund", "timesheet_shortfall", "early_termination", "duplicate_payment", "promo_adjustment", "guarantee_refund", "tax_correction", "other"] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export const REASON_LABELS: Record<ReasonCode, string> = {
  refund: "Refund",
  timesheet_shortfall: "Timesheet shortfall",
  early_termination: "Early termination",
  duplicate_payment: "Duplicate payment",
  promo_adjustment: "Promo adjustment",
  guarantee_refund: "Guarantee refund",
  tax_correction: "Tax correction",
  other: "Other",
};

/** "CN-021226-07": the invoice number format (IST day, then the serial) behind the credit note's own prefix. */
export const formatCreditNoteNumber = (issuedAt: Date, serial: number): string => `CN-${formatInvoiceNumber(issuedAt, serial)}`;

/** What the plan needs to know about the invoice being credited. */
export type OriginalFacts = { status: string; amountMinor: number; currency: string; buyer: RowBuyer | null };

export type CreditPlan = { kind: "ok"; split: GstSplit } | { kind: "invalid" | "not_paid" | "wrong_currency" } | { kind: "over_cap"; leftMinor: number };

const norm = (s: unknown) => String(s ?? "").trim().toUpperCase();

/** `creditedMinor`: the issued (not void) credit notes already against this invoice. */
export function planCreditNote(original: OriginalFacts, creditedMinor: number, req: { amountMinor: number; currency: string }): CreditPlan {
  if (!Number.isInteger(req.amountMinor) || req.amountMinor <= 0) return { kind: "invalid" };
  if (!isSettledStatus(original.status)) return { kind: "not_paid" };
  if (norm(req.currency) !== norm(original.currency)) return { kind: "wrong_currency" };
  const leftMinor = Math.max(0, original.amountMinor - creditedMinor);
  if (req.amountMinor > leftMinor) return { kind: "over_cap", leftMinor };
  return { kind: "ok", split: gstOf(req.amountMinor, original.currency, original.buyer) };
}
