import { formatIstStamp } from "../../format.ts";
import type { AdminInvoiceRow } from "../invoice-rows.ts";
import { collegeDocRow, internDocRow, type DocKind, type DocParty, type DocumentRow } from "./documents.ts";
import type { EmployerInvoiceRow, InvoiceCategory } from "./employer-invoices.ts";
import { invoiceDocHref } from "./employer-invoices.ts";

/**
 * Billing & payments › Invoices & billing (owner notebook, 5 Dec 2026): every invoice Findtern issued, one list. Columns:
 * invoice number, date, invoice to, total, currency, CGST+SGST and IGST with their amounts, status, category. Each row
 * opens (view / download) the very document the customer holds, and can be sent again to its "invoice to" address.
 *
 * Built from the rows the section pages already load (Employers › Invoices, Intern › Invoices, College › Invoices), so a
 * category or an amount here is always the one those pages show. Only issued invoices are listed: an unpaid accepted
 * offer has no invoice yet (it stays on Employers › Invoices as Pending).
 */

export const BILLING_CATEGORIES = ["activation", "hiring_fee", "hiring_fee_stipend", "ft_conversion", "payroll", "pro", "college", "stipend"] as const;
export type BillingCategory = (typeof BILLING_CATEGORIES)[number];
export const BILLING_CATEGORY_LABEL: Record<BillingCategory, string> = {
  activation: "Candidate activation fee",
  hiring_fee: "Hiring fee",
  hiring_fee_stipend: "Hiring fee + stipend",
  ft_conversion: "Full-time conversion fee",
  payroll: "Payroll",
  pro: "Findtern Pro",
  college: "College invoice",
  // Not in the notebook's seven: a monthly stipend-only employer invoice (Employers › Invoices calls it Stipend). Shown
  // only when one exists, so no invoice is left without a category.
  stipend: "Stipend",
};

export type BillingInvoiceRow = {
  key: string;
  category: BillingCategory;
  number: string;
  /** ISO instant the invoice is dated. */
  date: string | null;
  party: DocParty;
  /** "Invoice to": the company, the candidate or the college. */
  to: string;
  /** Where Send invoice goes (the address on record); "" when there is none. */
  toEmail: string;
  totalMinor: number;
  currency: "INR" | "USD";
  /** CGST + SGST together, or null when the invoice has none. */
  cgstSgstMinor: number | null;
  igstMinor: number | null;
  /** Export of services in dollars: no GST at all. */
  export: boolean;
  /** paid, pending, refunded, partially_refunded … (the document's own status). */
  status: string;
  href: string;
  /** What the send route resolves again on the server (it never trusts the address from the browser). */
  doc: { kind: DocKind; id: string; party: DocParty };
};

const email = (v: string | null | undefined) => (v && v.includes("@") ? v.trim() : "");

const EMPLOYER_CATEGORY: Record<InvoiceCategory, BillingCategory> = {
  hiring_fee: "hiring_fee",
  hiring_fee_stipend: "hiring_fee_stipend",
  stipend: "stipend",
  ft_conversion: "ft_conversion",
  pro: "pro",
  payroll: "payroll",
};

/** An employer invoice from Employers › Invoices; null while it is only an accepted offer (no invoice yet). */
export function employerBillingRow(r: EmployerInvoiceRow): BillingInvoiceRow | null {
  const href = invoiceDocHref(r);
  if (!href || !r.number || !r.orderRowId) return null;
  return {
    key: `e:${r.key}`,
    category: EMPLOYER_CATEGORY[r.category],
    number: r.number,
    date: r.at,
    party: "employer",
    to: r.company,
    toEmail: email(r.email),
    totalMinor: r.totalMinor,
    currency: r.currency,
    cgstSgstMinor: r.gstType === "CGST+SGST" ? r.gstMinor : null,
    igstMinor: r.gstType === "IGST" ? r.gstMinor : null,
    export: r.currency === "USD",
    status: r.state,
    href,
    doc: { kind: r.docKind ?? "invoice", id: r.orderRowId, party: "employer" },
  };
}

function fromDoc(d: DocumentRow, category: BillingCategory, toEmail: string): BillingInvoiceRow {
  const g = d.gst;
  return {
    key: `${d.party}:${d.id}`,
    category,
    number: d.number,
    date: d.date,
    party: d.party,
    to: d.partyName,
    toEmail: email(toEmail),
    totalMinor: d.amountMinor,
    currency: d.currency,
    cgstSgstMinor: g && g.cgstMinor + g.sgstMinor > 0 ? g.cgstMinor + g.sgstMinor : null,
    igstMinor: g && g.igstMinor > 0 ? g.igstMinor : null,
    export: d.currency === "USD",
    status: d.status,
    href: d.href,
    doc: { kind: d.kind, id: d.id, party: d.party },
  };
}

/** A candidate's activation-fee invoice (Intern › Invoices). */
export function internBillingRow(r: AdminInvoiceRow): BillingInvoiceRow | null {
  const d = internDocRow(r);
  return d && d.number ? fromDoc(d, "activation", r.partyEmail) : null;
}

/** A college's seat invoice (College › Invoices); sent to the college's TPO address. */
export function collegeBillingRow(r: AdminInvoiceRow): BillingInvoiceRow | null {
  const d = collegeDocRow(r);
  return d && d.number ? fromDoc(d, "college", r.partyEmail) : null;
}

/** Newest first; one key per document (an id can only appear once). */
export function billingRows(parts: { employer: readonly EmployerInvoiceRow[]; intern: readonly AdminInvoiceRow[]; college: readonly AdminInvoiceRow[] }): BillingInvoiceRow[] {
  const seen = new Set<string>();
  const out: BillingInvoiceRow[] = [];
  for (const r of [...parts.employer.map(employerBillingRow), ...parts.intern.map(internBillingRow), ...parts.college.map(collegeBillingRow)]) {
    if (!r || seen.has(r.key)) continue;
    seen.add(r.key);
    out.push(r);
  }
  const t = (r: BillingInvoiceRow) => (r.date ? Date.parse(r.date) || 0 : 0);
  return out.sort((a, b) => t(b) - t(a));
}

/* ── filters ───────────────────────────────────────────────────────────── */

export type BillingStatus = "paid" | "pending" | "refunded";
/** A status as the Status filter groups it: a part refund still counts as refunded money. */
export const statusGroup = (s: string): BillingStatus | "other" => (s === "paid" ? "paid" : s === "pending" || s === "issued" || s === "sent" ? "pending" : s.includes("refund") ? "refunded" : "other");

/** `from` / `to`: YYYY-MM-DD India days, both included; "" leaves that end open. */
export type BillingFilter = { category: BillingCategory | ""; status: BillingStatus | ""; currency: "INR" | "USD" | ""; party: DocParty | ""; from: string; to: string };
export const NO_BILLING_FILTER: BillingFilter = { category: "", status: "", currency: "", party: "", from: "", to: "" };

const istDay = (iso: string | null) => (iso ? formatIstStamp(iso).slice(0, 10) : "");

function matches(r: BillingInvoiceRow, f: BillingFilter, skip?: keyof BillingFilter): boolean {
  if (skip !== "category" && f.category && r.category !== f.category) return false;
  if (skip !== "status" && f.status && statusGroup(r.status) !== f.status) return false;
  if (skip !== "currency" && f.currency && r.currency !== f.currency) return false;
  if (skip !== "party" && f.party && r.party !== f.party) return false;
  const d = istDay(r.date);
  if (f.from && !(d && d >= f.from)) return false;
  if (f.to && !(d && d <= f.to)) return false;
  return true;
}

export const filterBilling = (rows: readonly BillingInvoiceRow[], f: BillingFilter): BillingInvoiceRow[] => rows.filter((r) => matches(r, f));

/** Each pill's count is the length of the list it opens (the other filters kept). */
export function billingCounts(rows: readonly BillingInvoiceRow[], f: BillingFilter) {
  const count = <K extends "category" | "status" | "currency" | "party">(k: K, value: (r: BillingInvoiceRow) => string) => {
    const out: Record<string, number> = { "": 0 };
    for (const r of rows) {
      if (!matches(r, f, k)) continue;
      out[""]++;
      const v = value(r);
      out[v] = (out[v] ?? 0) + 1;
    }
    return out;
  };
  return {
    category: count("category", (r) => r.category),
    status: count("status", (r) => statusGroup(r.status)),
    currency: count("currency", (r) => r.currency),
    party: count("party", (r) => r.party),
  };
}

/** What the listed invoices add up to, per currency (a list mixes ₹ and $ only as two sums). */
export function billingTotals(rows: readonly BillingInvoiceRow[]): { INR: number; USD: number; count: number } {
  const out = { INR: 0, USD: 0, count: rows.length };
  for (const r of rows) out[r.currency] += r.totalMinor;
  return out;
}
