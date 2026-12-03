import { formatIstStamp, formatMoney } from "../../format.ts";
import type { CsvColumn } from "../csv.ts";
import { inDateRange, invoiceFilters } from "../invoice-rows.ts";
import { istMonthKey } from "../revenue.ts";
import type { CandidateRoute, FeeRow } from "./candidates.ts";
import { FILTERS } from "./contract.ts";
import { parseUrlSorts, sortRows, type SortValue } from "./multi-sort.ts";

/**
 * Billing & payments › Intern › Invoices (owner sketch 3, 2 Dec 2026): one plain list of the activation-fee payments that
 * were paid and carry a tax invoice. Pure (no DB, no React): the page, the strip, the finding and the CSV all read these
 * functions, and the Reports tab buckets the very same rows (`invoicedFees`, `feeDate`), so a month there equals the
 * invoices here for the same dates.
 */

/** A fee row with the student's phone (users.phone_number), which no fee loader reads. */
export type InvoiceRow = FeeRow & { phone: string | null };
export const invoiceRowOf = (r: FeeRow, phone: string | null): InvoiceRow => ({ ...r, phone });

/** The date a fee counts on: when it was paid. */
export const feeDate = (r: Pick<FeeRow, "paidAt" | "createdAt">) => r.paidAt ?? r.createdAt;

/** The one rule for "an invoice": the fee was paid and a tax invoice exists (not ₹0, not a checkout, not marked paid elsewhere). */
export const invoicedFees = (rows: readonly FeeRow[]) => rows.filter((r) => r.status === "completed" && r.hasInvoice && r.invoiceNumber);

/* ── filters ─────────────────────────────────────────────────────────── */

export type InvoiceFilters = {
  q: string;
  from: string;
  to: string;
  /** Total (GST included), ₹ typed in rupees, kept in minor units; null = open. */
  minMinor: number | null;
  maxMinor: number | null;
  /** "with": a code or an upfront discount was applied; "none": neither. */
  promo: "with" | "none" | "";
  /** The row's GST type: "igst" (other state) or "cgst" (CGST + SGST, Rajasthan). */
  gst: "igst" | "cgst" | "";
  /** The old `?route=` link: who covered the fee. */
  route: CandidateRoute | "";
  /** The old `?status=pending` link: a fee with an invoice is a paid one, so nothing is pending here. */
  status: "pending" | "";
};

const rupees = (v: string | undefined): number | null => (v && /^\d{1,9}(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : null);

export function parseInvoiceFilters(p: Record<string, string | undefined>): InvoiceFilters {
  const { from, to } = invoiceFilters(p);
  return {
    q: (p.q ?? "").replaceAll("\u0000", "").trim(),
    from,
    to,
    minMinor: rupees(p.min),
    maxMinor: rupees(p.max),
    promo: p.promo === "with" || p.promo === "none" ? p.promo : "",
    gst: p.gst === "igst" || p.gst === "cgst" ? p.gst : "",
    route: p.route && p.route in FILTERS.route ? (p.route as CandidateRoute) : "",
    status: p.status === "pending" ? "pending" : "",
  };
}

/** Name, email and promo are what the search reads. */
export function filterInvoices(rows: readonly InvoiceRow[], f: InvoiceFilters): InvoiceRow[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (f.status === "pending") return [];
  return rows.filter((r) => {
    if (words.length) {
      const hay = [r.internName, r.email, r.promo.codeLabel ?? ""].join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    if (!inDateRange(feeDate(r), f.from, f.to)) return false;
    if (f.minMinor !== null && r.amountMinor < f.minMinor) return false;
    if (f.maxMinor !== null && r.amountMinor > f.maxMinor) return false;
    if (f.promo && (r.promo.codeLabel !== null) !== (f.promo === "with")) return false;
    if (f.gst && r.gst.mode !== (f.gst === "igst" ? "inter" : "intra")) return false;
    return !f.route || r.route === f.route;
  });
}

/* ── the strip and the finding ───────────────────────────────────────── */

export type InvoiceStats = { count: number; totalMinor: number; promoMinor: number; cgstSgstMinor: number; igstMinor: number };

/** What the filtered rows add up to; the strip is only ever this. GST is inside the Total (GST included). */
export function invoiceStats(rows: readonly InvoiceRow[]): InvoiceStats {
  const s: InvoiceStats = { count: rows.length, totalMinor: 0, promoMinor: 0, cgstSgstMinor: 0, igstMinor: 0 };
  for (const r of rows) {
    s.totalMinor += r.amountMinor;
    s.promoMinor += r.promo.discountMinor;
    s.cgstSgstMinor += r.gst.cgstMinor + r.gst.sgstMinor;
    s.igstMinor += r.gst.igstMinor;
  }
  return s;
}

const inr = (minor: number) => formatMoney(minor, "INR", { decimals: 2, zeroLabel: false });

/** The line under the title: this India month's money, over every invoice (not the filtered ones). */
export function invoiceMonthFinding(rows: readonly InvoiceRow[], now: Date): string {
  if (!rows.length) return "No invoices yet";
  const month = istMonthKey(now);
  const mine = rows.filter((r) => istMonthKey(feeDate(r)) === month);
  if (!mine.length) return `No invoices this month yet · ${rows.length} in all`;
  const students = new Set(mine.map((r) => r.internId)).size;
  return `${inr(invoiceStats(mine).totalMinor)} collected from ${students} ${students === 1 ? "student" : "students"} this month`;
}

/* ── columns ─────────────────────────────────────────────────────────── */

/** The columns in the order the sketch gives them; Date and College are opt-in (`?cols=date,college`). */
export const INVOICE_KEYS = ["name", "email", "phone", "date", "promo", "college", "total", "discount", "cgst", "igst", "invoice"] as const;
export type InvoiceKey = (typeof INVOICE_KEYS)[number];
export const OPTIONAL_INVOICE_KEYS = ["date", "college"] as const;
export type OptionalInvoiceKey = (typeof OPTIONAL_INVOICE_KEYS)[number];

export const INVOICE_HEADERS: Record<InvoiceKey, string> = {
  name: "Name",
  email: "Email",
  phone: "Ph. No",
  date: "Date",
  promo: "Promo",
  college: "College associated",
  total: "Total",
  discount: "Promo discount",
  cgst: "CGST/SGST",
  igst: "IGST",
  invoice: "Invoice",
};

export const parseInvoiceCols = (v: string | undefined): OptionalInvoiceKey[] => OPTIONAL_INVOICE_KEYS.filter((k) => (v ?? "").split(",").includes(k));

/** The columns on screen, in order: every base column plus the opted-in ones. The table and the CSV both start here. */
export const activeInvoiceKeys = (cols: readonly OptionalInvoiceKey[]): InvoiceKey[] =>
  INVOICE_KEYS.filter((k) => !(OPTIONAL_INVOICE_KEYS as readonly string[]).includes(k) || (cols as readonly string[]).includes(k));

const major = (minor: number) => (minor / 100).toFixed(2);
/** CGST + SGST and IGST are exclusive: the one that does not apply is blank ("NA" on screen). */
const intra = (r: InvoiceRow) => (r.gst.mode === "intra" ? major(r.gst.cgstMinor + r.gst.sgstMinor) : "");
const inter = (r: InvoiceRow) => (r.gst.mode === "inter" ? major(r.gst.igstMinor) : "");

const CSV_VALUE: Record<InvoiceKey, (r: InvoiceRow) => string> = {
  name: (r) => r.internName,
  email: (r) => r.email,
  phone: (r) => r.phone ?? "",
  date: (r) => formatIstStamp(feeDate(r)).slice(0, 10),
  promo: (r) => r.promo.codeLabel ?? "",
  college: (r) => r.collegeName ?? "",
  total: (r) => major(r.amountMinor),
  discount: (r) => major(r.promo.discountMinor),
  cgst: intra,
  igst: inter,
  invoice: (r) => r.invoiceNumber ?? "",
};

export const invoiceCsvColumns = (cols: readonly OptionalInvoiceKey[]): CsvColumn<InvoiceRow>[] =>
  activeInvoiceKeys(cols).map((k) => ({ header: INVOICE_HEADERS[k], value: CSV_VALUE[k] }));

/* ── sorting: the page and the CSV sort the same way (multi-sort.ts, `sort`/`dir`/`then` in the URL) ──────────────── */

const SORT_VALUE: Record<Exclude<InvoiceKey, "invoice">, (r: InvoiceRow) => SortValue> = {
  name: (r) => r.internName.trim().toLowerCase() || null,
  email: (r) => r.email,
  phone: (r) => r.phone,
  date: (r) => {
    const t = Date.parse(feeDate(r) ?? "");
    return Number.isNaN(t) ? null : t;
  },
  promo: (r) => r.promo.codeLabel,
  college: (r) => r.collegeName,
  total: (r) => r.amountMinor,
  discount: (r) => r.promo.discountMinor,
  cgst: (r) => (r.gst.mode === "intra" ? r.gst.cgstMinor + r.gst.sgstMinor : null),
  igst: (r) => (r.gst.mode === "inter" ? r.gst.igstMinor : null),
};
export const INVOICE_SORT_KEYS = Object.keys(SORT_VALUE) as Exclude<InvoiceKey, "invoice">[];

/** The rows in the URL's sort order (several keys allowed); no sort keeps the loader's order (newest first). */
export function sortInvoices(rows: readonly InvoiceRow[], params: Record<string, string | undefined>): InvoiceRow[] {
  const keys = parseUrlSorts(params, INVOICE_SORT_KEYS);
  return sortRows(rows, keys, (r, k) => SORT_VALUE[k as keyof typeof SORT_VALUE](r));
}
