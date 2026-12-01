import { INR_PER_USD } from "../../currency.ts";
import { formatIstStamp } from "../../format.ts";
import { payoutReceiptNumber } from "../../payout-receipt.ts";
import { invoiceBuyerOf } from "../../invoice-buyer.ts";
import { payrollInvoiceHtml } from "../../invoice-premium.ts";
import { manualInvoiceFacts, manualInvoiceStatus, payrollInvoiceInputOf, type ManualInvoiceRow, type PayrollInvoiceContext } from "../../payroll-invoice-view.ts";
import type { GstSplit } from "../../gst.ts";
import type { CsvColumn } from "../csv.ts";
import { parseDateRange } from "../date-range.ts";
import { gstCsvCells, gstOf } from "../gst-split.ts";
import { displayInvoiceNumber, displayStatus, gstOfRow, hasTaxInvoice, INVOICE_KINDS, type AdminInvoiceRow } from "../invoice-rows.ts";
import { allows, requiredPermissions } from "../permissions.ts";
import { FILTERS } from "./contract.ts";

/**
 * "Invoices & billing": every document Findtern issues, as one row type, with one way to open each (the same HTML the
 * customer gets). Pure (no DB, no env): `documents-load.ts` plugs the database sources in; credit notes and college
 * vouchers plug in the same way (`DocumentSource`), so this file never learns about their tables.
 */

export type DocKind = keyof typeof FILTERS.doc;
export const DOC_KINDS = Object.keys(FILTERS.doc) as DocKind[];
export type DocParty = "employer" | "candidate" | "college";
const PARTIES: DocParty[] = ["employer", "candidate", "college"];

export type DocumentRow = {
  kind: DocKind;
  party: DocParty;
  partyName: string;
  number: string;
  /** ISO instant the document is dated (paid / issued). */
  date: string | null;
  /** Candidates and colleges are always INR; only an employer document can be USD. */
  currency: "INR" | "USD";
  /** The amount on the document, minor units, shown positive (a credit note's sign is the kind's job). */
  amountMinor: number;
  /** The GST split on the document's own buyer; null for a document that is not a tax document (payment advice, voucher). */
  gst: GstSplit | null;
  status: string;
  id: string;
  /** Where the document renders (`/api/admin/finance/document`). */
  href: string;
};

export type RenderedDocument = { html: string; fileName: string; number: string };

/**
 * One kind of document: how to list its rows and how to render one by id. `party` tells the render route which table an
 * id belongs to when one kind spans several (tax invoices: employer, candidate, college). A render returns null for an
 * id the source does not hold, which is what keeps one kind's id from opening another's document.
 */
export type DocumentSource = {
  kind: DocKind;
  party?: DocParty;
  list: () => Promise<DocumentRow[]>;
  render: (id: string) => Promise<RenderedDocument | null>;
};

export const DOCUMENT_PATH = "/api/admin/finance/document";
export const documentHref = (kind: DocKind, id: string, party?: DocParty): string =>
  `${DOCUMENT_PATH}?kind=${kind}&id=${encodeURIComponent(id)}${party ? `&party=${party}` : ""}`;

// ── filters ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type DocumentFilters = { doc?: DocKind; q?: string; currency?: "INR" | "USD"; from?: string; to?: string };

const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);

/** The URL params the list and its CSV share (contract FILTERS.doc / currency + q + from / to); anything unknown is dropped. */
export function parseDocumentFilters(p: Record<string, string | undefined>): DocumentFilters {
  const out: DocumentFilters = {};
  if (p.doc && p.doc in FILTERS.doc) out.doc = p.doc as DocKind;
  const q = p.q?.trim().slice(0, 100);
  if (q) out.q = q;
  if (p.currency === "INR" || p.currency === "USD") out.currency = p.currency;
  if (day(p.from)) out.from = p.from;
  if (day(p.to)) out.to = p.to;
  return out;
}

/** Currency narrows employer documents only: candidates and colleges are rupee-only, so they are not part of a currency choice. */
export function filterDocuments(rows: readonly DocumentRow[], f: DocumentFilters): DocumentRow[] {
  const { from, toExclusive } = parseDateRange({ from: f.from, to: f.to });
  const q = f.q?.toLowerCase();
  return rows.filter((r) => {
    if (f.doc && r.kind !== f.doc) return false;
    if (f.currency && (r.party !== "employer" || r.currency !== f.currency)) return false;
    if (q && !r.partyName.toLowerCase().includes(q) && !r.number.toLowerCase().includes(q)) return false;
    const t = r.date ? Date.parse(r.date) : NaN;
    if (from && !(t >= from.getTime())) return false;
    if (toExclusive && !(t < toExclusive.getTime())) return false;
    return true;
  });
}

/** Every source's rows (only the sources the kind filter can match), filtered, newest first. */
export async function collectDocuments(sources: readonly DocumentSource[], f: DocumentFilters): Promise<DocumentRow[]> {
  const lists = await Promise.all(sources.filter((s) => !f.doc || s.kind === f.doc).map((s) => s.list()));
  const when = (r: DocumentRow) => (r.date ? Date.parse(r.date) : 0) || 0;
  return filterDocuments(lists.flat(), f).sort((a, b) => when(b) - when(a));
}

/** The document for (kind, id[, party]) from the first source that holds it, or null. */
export async function renderDocument(sources: readonly DocumentSource[], kind: DocKind, id: string, party?: DocParty): Promise<RenderedDocument | null> {
  for (const s of sources) {
    if (s.kind !== kind || (party && s.party && s.party !== party)) continue;
    const doc = await s.render(id);
    if (doc) return doc;
  }
  return null;
}

// ── row mappers: one per source, over the rows the customer-side loaders already build ──────────────────────────────

const when = (r: Pick<AdminInvoiceRow, "paidAt" | "createdAt">) => r.paidAt ?? r.createdAt ?? null;
const inr = (minor: number, currency: string | null | undefined) => (currency === "USD" ? Math.round(minor * INR_PER_USD) : minor);

function taxDocRow(r: AdminInvoiceRow, party: DocParty, id: string, prefix: string): DocumentRow {
  // A candidate's dollar-sourced amount is shown in rupees at the fixed rate; its tax stays what the invoice charged.
  const candidate = party !== "employer";
  return {
    kind: "invoice",
    party,
    partyName: r.partyName,
    number: displayInvoiceNumber(r, prefix) ?? "",
    date: when(r),
    currency: candidate ? "INR" : r.currency === "USD" ? "USD" : "INR",
    amountMinor: candidate ? inr(r.amountMinor, r.currency) : r.amountMinor,
    gst: gstOfRow(r),
    status: displayStatus(r),
    id,
    href: documentHref("invoice", id, party),
  };
}

/** Employer tax invoice (an order with money received). Null when there is no document to open. */
export const employerDocRow = (r: AdminInvoiceRow): DocumentRow | null => (hasTaxInvoice(r) ? taxDocRow(r, "employer", r.id, INVOICE_KINDS.employer.invoicePrefix) : null);

/** Intern activation invoice. */
export const internDocRow = (r: AdminInvoiceRow): DocumentRow | null => (hasTaxInvoice(r) ? taxDocRow(r, "candidate", r.id, INVOICE_KINDS.intern.invoicePrefix) : null);

/** College seat invoice: the id is the seat batch that holds the GST serial. */
export const collegeDocRow = (r: AdminInvoiceRow): DocumentRow | null =>
  r.invoiceBatchId ? taxDocRow(r, "college", r.invoiceBatchId, INVOICE_KINDS.college.invoicePrefix) : null;

/** A payroll (manual) invoice: always a dollar export to a company abroad, no GST. Null when it has no number or facts. */
export function manualDocRow(row: ManualInvoiceRow & { raw: unknown }, companyName: string): DocumentRow | null {
  const facts = manualInvoiceFacts(row.raw);
  if (!facts || !row.invoiceNumber) return null;
  const date = facts.issuedAt ?? row.createdAt;
  return {
    kind: "manual",
    party: "employer",
    partyName: companyName,
    number: row.invoiceNumber,
    date: date ? date.toISOString() : null,
    currency: "USD",
    amountMinor: row.amountMinor,
    gst: gstOf(row.amountMinor, "USD", invoiceBuyerOf(row.raw, null)),
    status: manualInvoiceStatus(row.status),
    id: row.id,
    href: documentHref("manual", row.id, "employer"),
  };
}

/** The payment advice of a paid payout: a record of a transfer, not a tax invoice. */
export function adviceDocRow(p: { id: string; amountMinor: number | null; currency: string | null; paidAt: Date | null; createdAt: Date | null }, internName: string): DocumentRow {
  const at = p.paidAt ?? p.createdAt;
  return {
    kind: "advice",
    party: "candidate",
    partyName: internName.trim() || "Candidate",
    number: payoutReceiptNumber(p.id),
    date: at ? at.toISOString() : null,
    currency: "INR",
    amountMinor: inr(p.amountMinor ?? 0, p.currency),
    gst: null,
    status: "paid",
    id: p.id,
    href: documentHref("advice", p.id, "candidate"),
  };
}

/** The printable payroll invoice for one row (what the employer's Orders page prints), or null without number or facts. */
export function manualInvoiceDoc(row: ManualInvoiceRow, ctx: PayrollInvoiceContext): RenderedDocument | null {
  const input = payrollInvoiceInputOf(row, ctx);
  return input ? { html: payrollInvoiceHtml(input), fileName: `Invoice-${input.invoiceNo.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`, number: input.invoiceNo } : null;
}

// ── the list's columns, which are also the CSV's ─────────────────────────────────────────────────────────────────────

const major = (minor: number) => (minor / 100).toFixed(2);
const FOR_LABEL: Record<DocParty, string> = { employer: "Employer", candidate: "Candidate", college: "College" };
const gstCell = (r: DocumentRow, pick: "cgst" | "sgst" | "igst" | "total" | "type") => (r.gst ? gstCsvCells(r.gst)[pick] : "");

/** One definition for the screen and the file, so an export cannot drift from what is listed. */
export const DOCUMENT_COLUMNS: CsvColumn<DocumentRow>[] = [
  { header: "Document", value: (r) => FILTERS.doc[r.kind] },
  { header: "For", value: (r) => FOR_LABEL[r.party] },
  { header: "Party", value: (r) => r.partyName },
  { header: "Number", value: (r) => r.number },
  { header: "Date", value: (r) => formatIstStamp(r.date).slice(0, 10) },
  { header: "Currency", value: (r) => r.currency },
  { header: "Amount", value: (r) => major(r.amountMinor) },
  { header: "CGST", value: (r) => gstCell(r, "cgst") },
  { header: "SGST", value: (r) => gstCell(r, "sgst") },
  { header: "IGST", value: (r) => gstCell(r, "igst") },
  { header: "Total GST", value: (r) => gstCell(r, "total") },
  { header: "GST type", value: (r) => gstCell(r, "type") },
  { header: "Status", value: (r) => r.status },
];

// ── access and the render request, as plain functions the route handlers call ────────────────────────────────────────

export type AdminSessionLike = { role: string; permissions?: readonly string[] } | null;
export type Refusal = { status: 401 | 403; error: string };

/** Admin with the money-read permission (the rule for `/api/admin/finance`), or the refusal. Never reveals whether an id exists. */
export function documentAccess(session: AdminSessionLike, pathname: string = DOCUMENT_PATH): Refusal | null {
  if (!session) return { status: 401, error: "Unauthenticated" };
  if (session.role !== "admin" || !allows(session.permissions, requiredPermissions(pathname, "GET"))) return { status: 403, error: "Your role doesn't allow this" };
  return null;
}

export type DocumentResponse = { status: number; error?: string } & Partial<RenderedDocument>;

/** GET /api/admin/finance/document: the guard, the input checks, then the one source that holds the id. 404 says the same thing for "unknown" and "wrong kind". */
export async function handleDocumentRequest(url: URL, session: AdminSessionLike, sources: readonly DocumentSource[]): Promise<DocumentResponse> {
  const refused = documentAccess(session);
  if (refused) return refused;
  const kind = url.searchParams.get("kind") ?? "";
  const id = url.searchParams.get("id") ?? "";
  const party = url.searchParams.get("party");
  if (!(kind in FILTERS.doc) || !/^[\w.-]{1,64}$/.test(id) || (party !== null && !PARTIES.includes(party as DocParty))) return { status: 400, error: "Unknown document" };
  const doc = await renderDocument(sources, kind as DocKind, id, (party as DocParty | null) ?? undefined);
  return doc ? { status: 200, ...doc } : { status: 404, error: "There is no document for this record." };
}
