import type { GstSplit } from "../gst.ts";

/**
 * The promo audit of one payment, the same words on every payment row (tables, details dialogs, CSV): the code applied
 * (name, or "College code: X"), the discount percent, the discount amount and the net payable. Pure (no DB, no React).
 * The GST on the discounted net is `gstOf(netPayable)` (gst-split.ts): the amount paid is already the discounted net.
 */

/** What the promo code's own row says (`promo_codes`): its kind, its value and the college it belongs to. */
export type PromoTerms = { type: string; value: number; collegeId: string | null };

export function promoTermsFromRow(r: { discountType: string; discountValue: number; collegeId: string | null }): PromoTerms {
  return { type: r.discountType, value: r.discountValue, collegeId: r.collegeId };
}

export type PromoAuditInput = {
  code: string | null;
  /** Discount in minor units; 0 when none is recorded. */
  discountMinor: number;
  /** What was charged, GST included: the net payable. */
  amountMinor: number;
  /** The payment says a college code paid it (raw.collegePromo). */
  collegePromo?: boolean;
  /** The code's row, when it still exists. */
  terms?: PromoTerms | null;
  /** The one-time hiring fee on the order: it is never discounted, so it is out of the percent base. */
  feeMinor?: number;
};

export type PromoAudit = {
  /** "SAVE10", "College code: JKLU25", "Upfront discount" (a discount with no code), or null for no promo. */
  codeLabel: string | null;
  /** The code's percent, or the share of the pre-discount charge a flat or uncoded discount took off; null when not known. */
  discountPercent: number | null;
  discountMinor: number;
  /** What the customer pays: the discounted net, GST included. */
  netPayableMinor: number;
  /** False for a code (or discount) with no amount on record: legacy rows stay honest. */
  recorded: boolean;
};

export function promoAudit(a: PromoAuditInput): PromoAudit {
  const discountMinor = Math.max(0, a.discountMinor);
  const recorded = discountMinor > 0;
  const college = a.collegePromo === true || Boolean(a.terms?.collegeId);
  const codeLabel = a.code ? (college ? `College code: ${a.code}` : a.code) : recorded ? "Upfront discount" : null;
  let discountPercent: number | null = null;
  if (a.terms?.type === "percentage") discountPercent = a.terms.value;
  else if (recorded) {
    const before = a.amountMinor + discountMinor - (a.feeMinor ?? 0);
    discountPercent = before > 0 ? Math.round((discountMinor / before) * 1000) / 10 : null;
  }
  return { codeLabel, discountPercent, discountMinor, netPayableMinor: a.amountMinor, recorded };
}

/** One short line for a table cell: "SAVE10 · 10% · −₹200 · net ₹1,800". */
export function promoAuditLine(a: PromoAudit, money: (minor: number) => string): string {
  if (!a.codeLabel) return "No promo";
  if (!a.recorded) return `${a.codeLabel} · discount not recorded`;
  const pct = a.discountPercent != null ? ` · ${a.discountPercent}%` : "";
  return `${a.codeLabel}${pct} · −${money(a.discountMinor)} · net ${money(a.netPayableMinor)}`;
}

/** The CSV cells, in the order the columns are written: code, discount %, discount, net payable (major units). */
export function promoCsvCells(a: PromoAudit): { code: string; percent: string; discount: string; net: string } {
  return {
    code: a.codeLabel ?? "",
    percent: a.discountPercent != null ? String(a.discountPercent) : "",
    discount: (a.discountMinor / 100).toFixed(2),
    net: (a.netPayableMinor / 100).toFixed(2),
  };
}

/** The labelled rows of a details dialog: the promo audit, then the GST on the discounted net (the amount paid) split as it was charged. */
export function auditEntries(audit: PromoAudit, gst: GstSplit, money: (minor: number) => string): { label: string; value: string }[] {
  const unknown = audit.codeLabel && !audit.recorded ? "Not recorded" : "-";
  return [
    { label: "Code applied", value: audit.codeLabel ?? "None" },
    { label: "Discount %", value: audit.discountPercent != null ? `${audit.discountPercent}%` : unknown },
    { label: "Discount", value: audit.recorded ? `−${money(audit.discountMinor)}` : unknown },
    { label: "Net payable (GST included)", value: money(audit.netPayableMinor) },
    ...(gst.mode === "export"
      ? [{ label: "GST", value: "Export, no GST" }]
      : [
          ...(gst.mode === "intra" ? [{ label: "CGST", value: money(gst.cgstMinor) }, { label: "SGST", value: money(gst.sgstMinor) }] : [{ label: "IGST", value: money(gst.igstMinor) }]),
          { label: "Total GST", value: money(gst.cgstMinor + gst.sgstMinor + gst.igstMinor) },
        ]),
  ];
}

/** One line for a record list: the GST as charged (CGST + SGST or IGST, or "Export, no GST"), then the promo audit when a code was used. */
export function auditLine(gst: GstSplit | null, audit: PromoAudit | null, money: (minor: number) => string): string {
  const tax = !gst ? "" : gst.mode === "export" ? "Export, no GST" : gst.mode === "intra" ? `CGST ${money(gst.cgstMinor)} · SGST ${money(gst.sgstMinor)}` : `IGST ${money(gst.igstMinor)}`;
  const promo = audit?.codeLabel ? promoAuditLine(audit, money) : "";
  return [tax, promo].filter(Boolean).join(" · ");
}
