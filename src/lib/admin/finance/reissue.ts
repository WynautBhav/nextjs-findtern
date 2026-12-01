import { placeOfSupply, splitGst, type GstSplit } from "../../gst.ts";
import type { InvoiceLine } from "../../invoice.ts";
import { buyerFromEmployer, type LiveEmployerBuyer } from "../../invoice-buyer.ts";
import { gstLine } from "../gst-split.ts";

/**
 * Tax-correction re-issue (owner spec, 1 Dec 2026): a paid invoice was taxed on the wrong GSTIN or state, so it is
 * cancelled by a credit note (reason `tax_correction`, GST exactly as first charged) and replaced by a new invoice on the
 * corrected buyer. This file is the decision only: pure, no DB, no numbering. The credit-note and invoice writers live
 * with the credit-notes and manual-invoice work; the lead wires them to `reissuePlan`'s output.
 *
 * Where the buyer's tax facts live (and which copy is frozen):
 *  - employer: frozen in `employer_payments.raw.invoiceBuyer` (lib/invoice-buyer.ts, written when the number is assigned);
 *    current = the `employers` row (gstNumber, state, country, billingPincode).
 *  - intern: frozen in `intern_payments.raw.buyer` = {state, pincode} at checkout (lib/gst.ts frozenAddress). Interns have
 *    no GSTIN and are India-only; current = `intern_onboarding` (state, pinCode).
 *  - college: NOT frozen. Seat invoices read `colleges.gstin/state` live (college/seat-invoice.ts), so a college edit
 *    already rewrites its old invoice and there is no frozen copy to compare. `frozenBuyerOf("college")` is null until a
 *    freeze exists (that would be migration 0067, not built).
 */

/** The four facts that decide an invoice's tax and what it prints about the buyer. */
export type TaxBuyer = { gstin: string | null; state: string | null; pincode: string | null; country: string | null };

export type PartyKind = "employer" | "intern" | "college";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const gstinOf = (v: unknown): string | null => text(v)?.toUpperCase() ?? null;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

/** The buyer as the issued invoice froze it, or null when the payment holds no snapshot (it then always reads the live profile). */
export function frozenBuyerOf(kind: PartyKind, raw: unknown): TaxBuyer | null {
  const r = obj(raw);
  if (kind === "employer") {
    const b = obj(r?.invoiceBuyer);
    return b && typeof b.name === "string" ? { gstin: gstinOf(b.gstin), state: text(b.state), pincode: text(b.pincode), country: text(b.country) } : null;
  }
  if (kind === "intern") {
    const b = obj(r?.buyer);
    return b && (text(b.state) || text(b.pincode)) ? { gstin: null, state: text(b.state), pincode: text(b.pincode), country: "India" } : null;
  }
  return null;
}

export type CurrentParty =
  | { kind: "employer"; employer: LiveEmployerBuyer }
  | { kind: "intern"; state?: string | null; pincode?: string | null }
  | { kind: "college"; gstin?: string | null; state?: string | null };

/** The buyer's profile today. */
export function currentBuyerOf(p: CurrentParty): TaxBuyer {
  if (p.kind === "employer") {
    const b = buyerFromEmployer(p.employer);
    return { gstin: gstinOf(b.gstin), state: text(b.state), pincode: text(b.pincode), country: text(b.country) };
  }
  if (p.kind === "intern") return { gstin: null, state: text(p.state), pincode: text(p.pincode), country: "India" };
  return { gstin: gstinOf(p.gstin), state: text(p.state), pincode: null, country: "India" };
}

const placeOf = (b: TaxBuyer, currency: string) => placeOfSupply({ currency, gstin: b.gstin, state: b.state, pincode: b.pincode, country: b.country });
const placeKey = (b: TaxBuyer, currency: string) => {
  const p = placeOf(b, currency);
  return p.kind === "india" ? `india:${p.stateCode}` : p.kind;
};

/**
 * Would the invoice read differently with the current buyer? Yes when the place of supply changes (CGST+SGST vs IGST, or
 * another state or export) or the GSTIN printed changes. A dollar invoice is an export with no GST, so it never does.
 */
export function buyerChanged(frozen: TaxBuyer, current: TaxBuyer, currency: string): boolean {
  if (currency.toUpperCase() !== "INR") return false;
  return placeKey(frozen, currency) !== placeKey(current, currency) || gstinOf(frozen.gstin) !== gstinOf(current.gstin);
}

export type ReissueOriginal = {
  invoiceNumber: string;
  /** ISO date of the original invoice. */
  invoiceDate: string;
  amountMinor: number;
  currency: string;
  /** The frozen buyer (`frozenBuyerOf`, or the live one for a row with no snapshot). */
  buyer: TaxBuyer;
  lines?: InvoiceLine[];
};

export type ReissuePlan =
  | { needed: false; reason: "same_buyer" | "export" }
  | {
      needed: true;
      /** For W3's credit note: the full amount, GST as originally charged. */
      creditNote: { originalInvoiceNumber: string; reasonCode: "tax_correction"; amountMinor: number; currency: string; gst: GstSplit; buyer: TaxBuyer };
      /** For W4's new invoice: same lines and amount, GST on the corrected place. */
      newInvoice: { amountMinor: number; currency: string; lines: InvoiceLine[]; gst: GstSplit; buyer: TaxBuyer };
      summary: string;
    };

const rupees = (minor: number) => `₹${(minor / 100).toFixed(2)}`;
const taxWords = (s: GstSplit) => gstLine(s, rupees).replace(" · ", " + ");

export function reissuePlan(original: ReissueOriginal, newBuyer: TaxBuyer): ReissuePlan {
  const { currency, amountMinor } = original;
  if (currency.toUpperCase() !== "INR") return { needed: false, reason: "export" };
  if (!buyerChanged(original.buyer, newBuyer, currency)) return { needed: false, reason: "same_buyer" };
  const old = splitGst(amountMinor, placeOf(original.buyer, currency));
  const next = splitGst(amountMinor, placeOf(newBuyer, currency));
  const gstinNote = gstinOf(original.buyer.gstin) !== gstinOf(newBuyer.gstin) ? `; GSTIN ${gstinOf(original.buyer.gstin) ?? "none"} to ${gstinOf(newBuyer.gstin) ?? "none"}` : "";
  return {
    needed: true,
    creditNote: { originalInvoiceNumber: original.invoiceNumber, reasonCode: "tax_correction", amountMinor, currency, gst: old, buyer: original.buyer },
    newInvoice: { amountMinor, currency, lines: original.lines ?? [], gst: next, buyer: newBuyer },
    summary: `${taxWords(old)} reversed; ${taxWords(next)} charged${gstinNote}`,
  };
}
