import { orderNotes, orderRecordedFee } from "../../billing-plan.ts";
import { orderForMonth } from "../../employer-credit.ts";
import { orderProposalIds } from "../../order-ids.ts";
import { isSubscriptionOrderRaw } from "../../employer-subscription.ts";
import { formatIstStamp } from "../../format.ts";
import type { GstSplit } from "../../gst.ts";
import { parseOffer } from "../../offer.ts";
import { addMoney, NO_MONEY, type Money } from "../billing/currency.ts";
import type { CsvColumn } from "../csv.ts";
import { isPpoOffer } from "../dashboard-board-pure.ts";
import { gstOf } from "../gst-split.ts";
import { promoAuditOfRow, type AdminInvoiceRow } from "../invoice-rows.ts";
import { documentHref } from "./documents.ts";
import type { PaymentRow } from "./employers.ts";

/**
 * Billing › Employers › Invoices (owner sketch, 4 Dec 2026): one row per employer invoice, paid ones and the accepted offers
 * still waiting on payment. Pure (no DB, no React): the loader plugs the data in, the table and its CSV read these
 * functions, so the screen and the file cannot disagree.
 *
 * The category rule lives in `invoiceCategory`. Its facts are the order's own notes (the same ones `employerInvoice` builds
 * the invoice lines from), so a category here always matches the lines on the invoice.
 */

/* ── category ────────────────────────────────────────────────────────── */

export const INVOICE_CATEGORIES = ["hiring_fee", "hiring_fee_stipend", "stipend", "ft_conversion", "pro", "payroll"] as const;
export type InvoiceCategory = (typeof INVOICE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<InvoiceCategory, string> = {
  hiring_fee: "Hiring fee",
  hiring_fee_stipend: "Hiring fee + stipend",
  stipend: "Stipend",
  ft_conversion: "Full-time conversion fee",
  pro: "Findtern Pro",
  // Monthly payroll invoices (owner, 5 Dec 2026): Employers › Payroll engagements and the older full-time-hires-abroad ones.
  payroll: "Payroll",
};

/** A hire an order covers: its proposal's offer (the offer says whether it is full-time, and whether it converts an internship). */
export type HireOffer = { offerDetails: unknown; currency?: string | null };

/**
 * What one employer order pays for.
 *  - Pro: a subscription order.
 *  - Full-time conversion fee: every hire on it is a full-time offer built on an internship (the PPO rule, `isPpoOffer`).
 *  - A plain full-time hire (not a conversion) is a Hiring fee.
 *  - An internship hire, from the order's notes: a due-month order is Stipend; a post-paid fee order is Hiring fee, plus
 *    stipend when it also covers Month 1; a monthly order is Stipend, plus hiring fee when it recorded one (its first
 *    instalment); an upfront order (any other mode) is Hiring fee + stipend.
 *  - A cart mixing kinds takes the wider bucket: conversions only stay "conversion" when nothing else is on the order.
 */
export function invoiceCategory(order: { raw: unknown; hires: ReadonlyMap<string, HireOffer> }): InvoiceCategory {
  if (isSubscriptionOrderRaw(order.raw)) return "pro";
  const { ids, dueIds, firstMonthIds, mode } = orderNotes(order.raw);
  const parts = new Set<"fee" | "stipend" | "ft">();
  // An order that names no hire still reads by its mode, as one internship hire.
  for (const id of ids.length ? ids : [""]) {
    const hire = order.hires.get(id);
    const fullTime = hire ? parseOffer(hire.offerDetails as never, hire.currency as never).fullTime !== null : false;
    if (fullTime) parts.add(isPpoOffer(hire!.offerDetails, true) ? "ft" : "fee");
    else if (dueIds.includes(id)) parts.add("stipend");
    else if (mode === "hiring_fee") {
      parts.add("fee");
      if (firstMonthIds.includes(id)) parts.add("stipend");
    } else if (mode === "monthly") {
      parts.add("stipend");
      if ((orderRecordedFee(order.raw, id) ?? 0) > 0) parts.add("fee");
    } else {
      parts.add("fee");
      parts.add("stipend");
    }
  }
  if (parts.size === 1 && parts.has("ft")) return "ft_conversion";
  parts.delete("ft");
  return parts.has("fee") && parts.has("stipend") ? "hiring_fee_stipend" : parts.has("fee") ? "hiring_fee" : "stipend";
}

/* ── cycle: which month(s) a payment was for ─────────────────────────── */

type CycleOrder = { id: string; status: string; raw: unknown; paidAt?: string | Date | null };

const monthsText = (ks: number[], of: number) => (ks.length === 0 ? null : ks.length === 1 ? `Month ${ks[0]} of ${of}` : `Months ${ks[0]}–${ks[ks.length - 1]} of ${of}`);

/**
 * "Month 2 of 3", "Months 1–3 of 3", per hire, from the same month-to-order rule the Stipend and Refunds pages use
 * (`orderForMonth` over the company's paid orders). Several hires on one order with the same months: "Month 2 of 3 · 2 hires";
 * different months: "Mixed months". Full-time hires and Findtern Pro have no months: null.
 */
export function invoiceCycle(order: CycleOrder, hires: ReadonlyMap<string, HireOffer>, companyOrders: readonly CycleOrder[]): string | null {
  if (isSubscriptionOrderRaw(order.raw)) return null;
  const labels: string[] = [];
  for (const id of orderProposalIds(order.raw as Record<string, unknown> | null)) {
    const hire = hires.get(id);
    if (!hire) continue;
    const offer = parseOffer(hire.offerDetails as never, hire.currency as never);
    if (offer.fullTime !== null || offer.months < 1) continue;
    const ks = Array.from({ length: offer.months }, (_, i) => i + 1).filter((k) => orderForMonth(id, k, companyOrders)?.id === order.id);
    const t = monthsText(ks, offer.months);
    if (t) labels.push(t);
  }
  if (labels.length === 0) return null;
  if (new Set(labels).size > 1) return "Mixed months";
  return labels.length > 1 ? `${labels[0]} · ${labels.length} hires` : labels[0];
}

/** The months a Cycle label names, for its segmented bar: "Month 2 of 6" is 2–2 of 6. "Mixed months" and none: null. */
export function cycleSpan(cycle: string | null): { from: number; to: number; of: number } | null {
  const m = cycle?.match(/^Months? (\d+)(?:–(\d+))? of (\d+)/);
  if (!m) return null;
  const from = Number(m[1]);
  const to = Number(m[2] ?? m[1]);
  const of = Number(m[3]);
  return from >= 1 && from <= to && to <= of ? { from, to, of } : null;
}

/** An accepted offer still unpaid is paid up front: every month of the internship. */
export const pendingCycle = (offer: { fullTime: unknown; months: number } | null): string | null => (offer && offer.fullTime === null && offer.months > 0 ? monthsText(Array.from({ length: offer.months }, (_, i) => i + 1), offer.months) : null);

/* ── rows ────────────────────────────────────────────────────────────── */

export type InvoiceChannel = "drive" | "normal" | "mixed";
export type InvoiceContact = { fpoc: string; email: string; phone: string };

export type EmployerInvoiceRow = {
  /** The order row (paid) or the accepted proposal (pending). */
  key: string;
  state: "paid" | "pending";
  employerId: string;
  company: string;
  fpoc: string;
  phone: string;
  email: string;
  promoCode: string | null;
  discountMinor: number;
  category: InvoiceCategory;
  /** The price before the promo (what was charged plus the discount): it goes in the category's one column. */
  grossMinor: number;
  /** What was charged, GST included. */
  totalMinor: number;
  currency: "INR" | "USD";
  /** "IGST", "CGST+SGST", "Export, no GST"; null when there is none. */
  gstType: string | null;
  gstMinor: number | null;
  /** `displayNumber ?? invoiceNumber`; null while unpaid. */
  number: string | null;
  /** The order row the invoice view / PDF opens; null while unpaid. */
  orderRowId: string | null;
  at: string | null;
  /** Drive when every hire came through a college drive, Normal when none did, mixed when both; null for Pro. */
  channel: InvoiceChannel | null;
  /** Which month(s) of the internship this payment was for (`invoiceCycle`); null when it has none. */
  cycle: string | null;
  /** Which document route opens it: an order's tax invoice (default) or a hand-made (manual) invoice such as payroll. */
  docKind?: "invoice" | "manual";
};

const cur = (c: string | null | undefined): "INR" | "USD" => (String(c ?? "INR").toUpperCase() === "USD" ? "USD" : "INR");

/** The `gstText` rule of the Payments tab, as two cells. */
export function gstCells(g: Pick<GstSplit, "cgstMinor" | "sgstMinor" | "igstMinor">, currency: string): { type: string | null; minor: number | null } {
  if (cur(currency) === "USD") return { type: "Export, no GST", minor: null };
  if (g.igstMinor) return { type: "IGST", minor: g.igstMinor };
  if (g.cgstMinor) return { type: "CGST+SGST", minor: g.cgstMinor + g.sgstMinor };
  return { type: null, minor: null };
}

const CHANNEL_OF = { Drive: "drive", Normal: "normal", Mixed: "mixed" } as const;

/** A paid employer order (Pro included) as an invoice row. GST, promo and number come from the helpers `paidPaymentRow` uses. */
export function paidInvoiceRow(r: AdminInvoiceRow, category: InvoiceCategory, contact: InvoiceContact, cycle: string | null = null): EmployerInvoiceRow {
  const promo = promoAuditOfRow(r);
  const gst = gstCells(gstOf(r.amountMinor, r.currency, r.buyer), r.currency);
  return {
    key: r.id,
    state: "paid",
    employerId: r.partyId,
    company: r.partyName,
    ...contact,
    promoCode: promo.codeLabel,
    discountMinor: promo.discountMinor,
    category,
    grossMinor: r.amountMinor + promo.discountMinor,
    totalMinor: r.amountMinor,
    currency: cur(r.currency),
    gstType: gst.type,
    gstMinor: gst.minor,
    number: r.displayNumber ?? r.invoiceNumber ?? null,
    orderRowId: r.id,
    at: r.paidAt ?? r.createdAt,
    channel: r.channel ? CHANNEL_OF[r.channel] : null,
    cycle,
  };
}

/** An accepted offer waiting on payment (`pendingPaymentRow`, priced as the checkout will): an upfront order, so Hiring fee + stipend, unless it is full-time. */
export function pendingInvoiceRow(p: PaymentRow, ppo: boolean, contact: InvoiceContact, cycle: string | null = null): EmployerInvoiceRow {
  const gst = gstCells(p.gst, p.currency);
  return {
    key: p.id,
    state: "pending",
    employerId: p.employerId,
    company: p.company,
    ...contact,
    promoCode: null,
    discountMinor: 0,
    category: p.type === "fulltime" ? (ppo ? "ft_conversion" : "hiring_fee") : "hiring_fee_stipend",
    grossMinor: p.amountMinor,
    totalMinor: p.amountMinor,
    currency: p.currency,
    gstType: gst.type,
    gstMinor: gst.minor,
    number: null,
    orderRowId: null,
    at: p.at,
    channel: p.channel,
    cycle,
  };
}

/** A payroll manual invoice (employer_payments, raw.kind manual_invoice, invoiceType payroll / payroll_engagement), void ones left out by the loader. No GST on payroll (owner, 4 Dec 2026); USD is an export. */
export function payrollInvoiceRow(
  p: { id: string; employerId: string; company: string; status: string; amountMinor: number; currency: string; invoiceNumber: string | null; paidAt: Date | string | null; raw: unknown },
  contact: InvoiceContact,
): EmployerInvoiceRow {
  const r = (p.raw && typeof p.raw === "object" ? p.raw : {}) as Record<string, unknown>;
  const period = (r.period && typeof r.period === "object" ? r.period : {}) as Record<string, unknown>;
  const start = typeof r.month === "string" ? r.month : typeof period.start === "string" ? period.start : "";
  const month = /^\d{4}-\d{2}/.test(start) ? new Date(`${start.slice(0, 7)}-01T00:00:00Z`).toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }) : null;
  const paid = p.status === "paid";
  const issuedAt = typeof r.issuedAt === "string" ? r.issuedAt : null;
  const at = paid && p.paidAt ? new Date(p.paidAt).toISOString() : issuedAt;
  return {
    key: p.id,
    state: paid ? "paid" : "pending",
    employerId: p.employerId,
    company: p.company,
    ...contact,
    promoCode: null,
    discountMinor: 0,
    category: "payroll",
    grossMinor: p.amountMinor,
    totalMinor: p.amountMinor,
    currency: cur(p.currency),
    gstType: cur(p.currency) === "USD" ? "Export, no GST" : null,
    gstMinor: null,
    number: p.invoiceNumber,
    orderRowId: p.id,
    at,
    channel: null,
    cycle: month,
    docKind: "manual",
  };
}

/* ── filters, facets, totals ─────────────────────────────────────────── */

/** `from` / `to`: YYYY-MM-DD India days, both included; "" leaves that end open. */
export type InvoiceFilters = { category: InvoiceCategory | ""; channel: "drive" | "normal" | ""; status: "paid" | "pending" | ""; currency: "INR" | "USD" | ""; from: string; to: string };
export const NO_FILTERS: InvoiceFilters = { category: "", channel: "", status: "", currency: "", from: "", to: "" };

/** The invoice's India day (the Invoice date column), so the date filter and the screen agree. */
export const invoiceDay = (r: Pick<EmployerInvoiceRow, "at">): string => (r.at ? formatIstStamp(r.at).slice(0, 10) : "");

/** A mixed order (some hires from a drive, some not) is under BOTH channel filters. */
export const inChannel = (r: Pick<EmployerInvoiceRow, "channel">, c: "drive" | "normal") => r.channel === c || r.channel === "mixed";

export function filterInvoices(rows: readonly EmployerInvoiceRow[], f: InvoiceFilters): EmployerInvoiceRow[] {
  return rows.filter(
    (r) =>
      (!f.category || r.category === f.category) &&
      (!f.channel || inChannel(r, f.channel)) &&
      (!f.status || r.state === f.status) &&
      (!f.currency || r.currency === f.currency) &&
      (!f.from || (invoiceDay(r) !== "" && invoiceDay(r) >= f.from)) &&
      (!f.to || (invoiceDay(r) !== "" && invoiceDay(r) <= f.to)),
  );
}

const VALUES = { category: INVOICE_CATEGORIES, channel: ["drive", "normal"], status: ["paid", "pending"], currency: ["INR", "USD"] } as const;

/** Per pill row: `all` and one count per value, each the length of the list that pill opens with the other filters kept. */
export function invoiceFacets(rows: readonly EmployerInvoiceRow[], f: InvoiceFilters): Record<keyof typeof VALUES, Record<string, number>> {
  const out = {} as Record<keyof typeof VALUES, Record<string, number>>;
  for (const key of Object.keys(VALUES) as (keyof typeof VALUES)[]) {
    out[key] = { all: filterInvoices(rows, { ...f, [key]: "" }).length };
    for (const v of VALUES[key]) out[key][v] = filterInvoices(rows, { ...f, [key]: v }).length;
  }
  return out;
}

/** What the rows add up to, ₹ and $ apart (never summed raw): charged on paid invoices, and still to be charged on pending ones. */
export function invoiceTotals(rows: readonly EmployerInvoiceRow[]): { paid: Money; pending: Money; paidCount: number; pendingCount: number } {
  let paid = NO_MONEY;
  let pending = NO_MONEY;
  let paidCount = 0;
  for (const r of rows) {
    if (r.state === "paid") {
      paid = addMoney(paid, r.totalMinor, r.currency);
      paidCount += 1;
    } else pending = addMoney(pending, r.totalMinor, r.currency);
  }
  return { paid, pending, paidCount, pendingCount: rows.length - paidCount };
}

/* ── columns: the owner's sketch, in its order ───────────────────────── */

export const INVOICE_COLUMNS = [
  { key: "company", header: "Company name" },
  { key: "fpoc", header: "FPOC name" },
  { key: "phone", header: "Phone" },
  { key: "email", header: "Email" },
  { key: "promo", header: "Promo" },
  { key: "category", header: "Category" },
  { key: "cycle", header: "Cycle" },
  { key: "hiring_fee", header: "Hiring fees" },
  { key: "hiring_fee_stipend", header: "Hiring fees + stipend" },
  { key: "stipend", header: "Stipend" },
  { key: "ft_conversion", header: "Full-time conversion fee" },
  { key: "pro", header: "Findtern Pro" },
  { key: "payroll", header: "Payroll" },
  { key: "discount", header: "Promo discount" },
  { key: "total", header: "Total" },
  { key: "currency", header: "Currency" },
  { key: "gstType", header: "GST type" },
  { key: "gstAmount", header: "GST amount" },
  { key: "number", header: "Invoice number" },
  { key: "doc", header: "View + Download" },
  { key: "date", header: "Invoice date" },
  { key: "channel", header: "Channel" },
  { key: "status", header: "Status" },
] as const;
export type InvoiceColumnKey = (typeof INVOICE_COLUMNS)[number]["key"];

export const CHANNEL_LABEL: Record<InvoiceChannel, string> = { drive: "Drive", normal: "Normal", mixed: "Drive + Normal" };
export const STATUS_LABEL = { paid: "Paid", pending: "Pending" } as const;

/** The invoice view / PDF a row opens (the same route as the Invoices & billing list); null while unpaid or with no number. */
export const invoiceDocHref = (r: Pick<EmployerInvoiceRow, "orderRowId" | "number" | "docKind">): string | null => (r.orderRowId && r.number ? documentHref(r.docKind ?? "invoice", r.orderRowId, "employer") : null);

const major = (minor: number) => (minor / 100).toFixed(2);
/** The category's one amount cell; every other category column is empty (a dash on screen). */
const inCategory = (c: InvoiceCategory) => (r: EmployerInvoiceRow) => (r.category === c ? major(r.grossMinor) : "");

/** The plain value of each column, for the CSV and the search: blank where the screen shows a dash. */
export const INVOICE_VALUE: Record<InvoiceColumnKey, (r: EmployerInvoiceRow) => string> = {
  company: (r) => r.company,
  fpoc: (r) => r.fpoc,
  phone: (r) => r.phone,
  email: (r) => r.email,
  promo: (r) => r.promoCode ?? "",
  category: (r) => CATEGORY_LABEL[r.category],
  cycle: (r) => r.cycle ?? "",
  hiring_fee: inCategory("hiring_fee"),
  hiring_fee_stipend: inCategory("hiring_fee_stipend"),
  stipend: inCategory("stipend"),
  ft_conversion: inCategory("ft_conversion"),
  pro: inCategory("pro"),
  payroll: inCategory("payroll"),
  discount: (r) => (r.discountMinor ? major(r.discountMinor) : ""),
  total: (r) => major(r.totalMinor),
  currency: (r) => r.currency,
  gstType: (r) => r.gstType ?? "",
  gstAmount: (r) => (r.gstMinor ? major(r.gstMinor) : ""),
  number: (r) => r.number ?? "",
  doc: (r) => invoiceDocHref(r) ?? "",
  date: (r) => invoiceDay(r),
  channel: (r) => (r.channel ? CHANNEL_LABEL[r.channel] : ""),
  status: (r) => STATUS_LABEL[r.state],
};

/** The CSV: exactly the table's columns, in its order. */
export const INVOICE_CSV: CsvColumn<EmployerInvoiceRow>[] = INVOICE_COLUMNS.map((c) => ({ header: c.header, value: INVOICE_VALUE[c.key] }));
