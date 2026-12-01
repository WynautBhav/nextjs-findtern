import { placeOfSupply, splitGst, type Buyer, type GstSplit } from "../gst.ts";

/**
 * GST on one payment row, in the words every finance screen and CSV shares: CGST + SGST (buyer in Rajasthan) or IGST
 * (any other state, or a state we cannot read), or "Export" (a USD buyer: no GST). One function per fact: the split is
 * `splitGst` over the row's own frozen buyer, never a hardcoded /1.18. Pure (no DB, no React).
 */

/** The row's own buyer (frozen on the payment where it was frozen); the currency comes from the row. */
export type RowBuyer = Omit<Buyer, "currency">;

/** The split of a GST-inclusive amount (minor units) for this buyer. A rupee amount of 0 splits to zeros. */
export function gstOf(amountMinor: number, currency: string | null | undefined, buyer: RowBuyer | null | undefined): GstSplit {
  return splitGst(amountMinor, placeOfSupply({ ...buyer, currency: currency || "INR" }));
}

/** The GST in the amount (CGST + SGST + IGST), minor units. */
export const gstTaxMinor = (s: GstSplit): number => s.cgstMinor + s.sgstMinor + s.igstMinor;

/** Segment totals over many rows. GST is a rupee tax: exports add nothing. */
export type GstTotals = { cgstMinor: number; sgstMinor: number; igstMinor: number; totalMinor: number };
export const NO_GST: GstTotals = { cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: 0 };

export function addGst(t: GstTotals, s: GstSplit): GstTotals {
  if (s.mode === "export") return t;
  return { cgstMinor: t.cgstMinor + s.cgstMinor, sgstMinor: t.sgstMinor + s.sgstMinor, igstMinor: t.igstMinor + s.igstMinor, totalMinor: t.totalMinor + gstTaxMinor(s) };
}

export const sumGst = (splits: readonly GstSplit[]): GstTotals => splits.reduce(addGst, NO_GST);

type Money = (minor: number) => string;

/** "CGST ₹9 · SGST ₹9", "IGST ₹18" or "Export" - the line under a GST figure. */
export function gstLine(s: GstSplit, money: Money): string {
  if (s.mode === "export") return "Export";
  return s.mode === "intra" ? `CGST ${money(s.cgstMinor)} · SGST ${money(s.sgstMinor)}` : `IGST ${money(s.igstMinor)}`;
}

/** The totals line of a tile: only the segments that have money, "No GST" when none. */
export function gstSegmentsLine(t: GstTotals, money: Money): string {
  const parts = [
    t.cgstMinor > 0 ? `CGST ${money(t.cgstMinor)}` : "",
    t.sgstMinor > 0 ? `SGST ${money(t.sgstMinor)}` : "",
    t.igstMinor > 0 ? `IGST ${money(t.igstMinor)}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No GST";
}

const major = (minor: number) => (minor / 100).toFixed(2);
export const GST_CSV_HEADERS = ["CGST", "SGST", "IGST", "Total GST", "GST type"] as const;

/** The five CSV cells for a row (major units, 2 decimals); an export row is 0.00 and typed "Export". */
export function gstCsvCells(s: GstSplit): { cgst: string; sgst: string; igst: string; total: string; type: string } {
  return {
    cgst: major(s.cgstMinor),
    sgst: major(s.sgstMinor),
    igst: major(s.igstMinor),
    total: major(gstTaxMinor(s)),
    type: s.mode === "export" ? "Export" : s.mode === "intra" ? "CGST + SGST" : "IGST",
  };
}
