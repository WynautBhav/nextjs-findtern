import { billingAddressProblem, type GstSplit, type InvoiceBuyerProfile } from "../gst.ts";
import type { InvoiceLine } from "../invoice.ts";
import type { StudentCohort } from "./billing/cohorts.ts";
import { addGst, gstOf, NO_GST, type GstTotals } from "./gst-split.ts";
import { promoAudit, type PromoAudit, type PromoTerms } from "./payment-audit.ts";
import type { PaidState, PaymentChannel, PaymentKind } from "./payment-kind.ts";
import { isFullWaiverGateway, isMoneyReceived } from "./revenue.ts";

/**
 * Employer orders and intern activation fees, as one row shape, plus the
 * filters both admin ledgers share. Pure (no DB, no React), so the page, the
 * CSV and the tests cannot disagree about which rows a filter keeps.
 */

/** One payment row, from either employer orders or intern activation fees. */
export type AdminInvoiceRow = {
  id: string;
  /**
   * The number the customer holds, from the shared `employerInvoice` (legacy DDMMYY-NN
   * before the 28 Oct switch-over). Set by the server for employer rows; wins over `invoiceNumber`.
   */
  displayNumber?: string | null;
  /** Invoice description and lines, from the same `employerInvoice` the employer's copy uses. Employer rows only. */
  invoiceDescription?: string;
  invoiceLines?: InvoiceLine[];
  /** The promo note, from the same builder; `undefined` for rows that do not use it (intern fees). */
  invoicePromo?: { code: string; discountMinor: number | null } | null;
  /** Credit used on the order, as the employer's invoice shows it. Employer rows only. */
  invoiceCredits?: { label: string; minor: number }[];
  /** FY serial stored at payment ("021126-124", or "FT/2026-27/0001" before 2 Nov 2026); null for unpaid / legacy rows. */
  invoiceNumber?: string | null;
  orderId: string;
  paymentId?: string | null;
  /** razorpay / free / manual; null when unknown. */
  gateway?: string | null;
  amountMinor: number;
  /** Refunded out of this order, in its own currency (0 or absent when none). The row stays "paid": a refund is a contra record. */
  refundedMinor?: number;
  /** Employer orders: rolled-over timesheet credit taken off the price ("Credit from Oct 2026"). */
  timesheetCredits?: { label: string; minor: number }[];
  currency: string;
  status: string;
  paidAt?: string | null;
  createdAt: string | null;
  partyId: string;
  partyName: string;
  partyEmail: string;
  /** The party's phone for the details window (admin only; the employer, the intern or the college's TPO). */
  partyPhone?: string | null;
  buyer: InvoiceBuyerProfile;
  /** Interns this order paid for (employer orders). */
  interns?: string;
  /** Employer orders: what it is, how its hires came, the hiring fee it recorded and whether money arrived (lib/admin/payment-kind). */
  kind?: PaymentKind;
  channel?: PaymentChannel | null;
  hiringFeeMinor?: number | null;
  paidState?: PaidState;
  promoCode?: string | null;
  /** The code's own row (kind, value, college), for the percent and the "College code" label; null when the code no longer exists. */
  promoTerms?: PromoTerms | null;
  /** A college code paid this fee (raw.collegePromo). */
  collegePromo?: boolean;
  /** Discount in minor units (0 = none recorded). */
  discountMinor?: number | null;
  /** Invoice line for the discount: the code, or legacy "Discount (10%)". */
  discountLabel?: string | null;
  /** Paid, but not every proposal could be hired - accounts should refund the difference. */
  needsReview?: boolean;
  /** Why accounts must look at it (settle flag, a duplicate payment, a refused amount), in words. */
  reviewReasons?: string[];
  /** The salary a payroll invoice passes on to the intern: collected, but not counted as revenue (revenue.ts passThroughMinorOf). */
  passThroughMinor?: number;
  /** Paid outside this ledger (only the profile's paid flag records it). */
  flagOnly?: boolean;
  /** A full-waiver code completed this order for free: the list value it took off, in the row's currency (the amount charged is 0). */
  waivedMinor?: number | null;
  /** Intern fees: who covered the fee (Billing's student cohort). Null for a student who has not settled. */
  paidBy?: PaidBy | null;
  /** Intern fees: the college that covered it, when `paidBy` is "college" and the student still belongs to one. */
  collegeName?: string | null;
  /** Intern fees, `paidBy` "college": a college code (college_code / promo) or another route (TPO, drive code, roster, drive waiver). */
  collegeRoute?: CollegeRoute | null;
  /**
   * College orders: the seat batch that holds the order's GST invoice serial, or null when there is none yet.
   * Absent on employer and intern rows.
   */
  invoiceBatchId?: string | null;
  /** College orders: seats bought, seats redeemed, and the carried-over credit taken off the order. */
  seats?: number;
  seatsUsed?: number;
  creditMinor?: number;
};

/** The CGST / SGST / IGST of a row, on its own frozen buyer (a USD row is an export: no GST). The one split every screen and CSV reads. */
export const gstOfRow = (r: Pick<AdminInvoiceRow, "amountMinor" | "currency" | "buyer">): GstSplit => gstOf(r.amountMinor, r.currency, r.buyer);

/**
 * The GST inside the money received over these rows, by segment: the rows the Paid tile counts (settled, not marked paid
 * elsewhere, not a test employer, not a waiver), each on its own buyer's split. Exports add nothing.
 */
export function ledgerGst(rows: readonly AdminInvoiceRow[], uncounted?: ReadonlySet<string>): GstTotals {
  return rows.reduce((t, r) => (r.flagOnly || uncounted?.has(r.id) || isFullWaiverGateway(r) || !RECEIVED_STATUSES.has(r.status) ? t : addGst(t, gstOfRow(r))), NO_GST);
}

/** The promo audit of a row: code applied, discount percent and amount, net payable (the GST on that net is `gstOfRow`). */
export const promoAuditOfRow = (r: AdminInvoiceRow): PromoAudit =>
  promoAudit({ code: r.promoCode ?? null, discountMinor: r.discountMinor ?? 0, amountMinor: r.amountMinor, collegePromo: r.collegePromo, terms: r.promoTerms, feeMinor: r.hiringFeeMinor ?? 0 });

/** Who covered an intern's activation fee. */
export const PAID_BY = ["self", "college", "promo", "waived"] as const;
export type PaidBy = (typeof PAID_BY)[number];
export const PAID_BY_LABEL: Record<PaidBy, string> = { self: "Self", college: "College", promo: "Promo", waived: "Waived" };

/** Billing's student cohort (cohorts.ts classifyStudent) read as "paid by": the rule lives there, this only renames it. */
export function paidByOf(cohort: StudentCohort): PaidBy | null {
  return cohort === "full" ? "self" : cohort === "unpaid" ? null : cohort;
}

/** How a college-sourced student joined: with a college code, or by another route. */
export type CollegeRoute = "code" | "other";

/**
 * Splits the College cohort. The live membership's `verified_by` says it (college_code and promo are codes; tpo, drive_code
 * and roster are the other routes); with no live membership the payment rows do (a college code writes raw.collegePromo, a
 * drive writes the college_drive waiver row). Anything else is "other".
 */
export function collegeRouteOf(verifiedBy: string | null | undefined, payments: readonly { gateway?: string | null; raw?: unknown }[]): CollegeRoute {
  if (verifiedBy) return verifiedBy === "college_code" || verifiedBy === "promo" ? "code" : "other";
  return payments.some((p) => (p.raw as { collegePromo?: unknown } | null | undefined)?.collegePromo === true) ? "code" : "other";
}

/**
 * A paid rupee fee with no usable state or PIN to tax it on (frozen on the payment, else the profile): it was taxed as IGST
 * and sits on the "Fix address" list. Dollar fees, free ones and unpaid rows have nothing to tax.
 */
export const addressMissing = (r: Pick<AdminInvoiceRow, "status" | "amountMinor" | "currency" | "buyer">): boolean =>
  r.status === "paid" && r.amountMinor > 0 && r.currency === "INR" && billingAddressProblem(r.buyer) !== null;

/** The fee segments of the Intern invoices summary, in the order shown. College splits in two where the data says how they joined. */
export const FEE_SEGMENTS = ["self", "promo", "college_code", "college_other", "waived"] as const;
export type FeeSegmentKey = (typeof FEE_SEGMENTS)[number];
export const FEE_SEGMENT_LABEL: Record<FeeSegmentKey, string> = {
  self: "Full",
  promo: "Promo code",
  college_code: "College code",
  college_other: "Other college route (TPO / drive / roster)",
  waived: "Waived",
};

/**
 * Paid intern fees by segment: how many, and the money received in rupees and in dollars, never added together. A row marked
 * paid elsewhere counts (it is a settled student) but its money is not received through this ledger, so it adds none. The
 * segment is Billing's cohort (`paidBy`); every counted row is a paid one, so the parts add up to the paid rows that have a cohort.
 */
export function feeSegments(rows: readonly AdminInvoiceRow[]): { key: FeeSegmentKey; label: string; count: number; inrMinor: number; usdMinor: number }[] {
  const out = FEE_SEGMENTS.map((key) => ({ key, label: FEE_SEGMENT_LABEL[key], count: 0, inrMinor: 0, usdMinor: 0 }));
  for (const r of rows) {
    if (!isPaidRow(r) || !r.paidBy) continue;
    const key: FeeSegmentKey = r.paidBy === "self" ? "self" : r.paidBy === "college" ? (r.collegeRoute === "code" ? "college_code" : "college_other") : r.paidBy;
    const seg = out.find((s) => s.key === key)!;
    seg.count += 1;
    if (r.flagOnly || !isMoneyReceived(r)) continue;
    if (r.currency === "USD") seg.usdMinor += r.amountMinor;
    else seg.inrMinor += r.amountMinor;
  }
  return out;
}

/** Money received. Settlement writes "paid" and nothing else (no legacy row says "captured"). */
export const isPaidRow = (r: Pick<AdminInvoiceRow, "status">) => r.status === "paid";

/** The badge value for a row: a paid order with money back is partially refunded / refunded (its stored status stays "paid"). */
export function displayStatus(r: Pick<AdminInvoiceRow, "status" | "amountMinor" | "refundedMinor">): string {
  if (!isPaidRow(r)) return r.status;
  const back = r.refundedMinor ?? 0;
  return back <= 0 ? "paid" : back >= r.amountMinor ? "refunded" : "partially_refunded";
}

/**
 * A tax invoice exists only for money actually received. Unpaid, failed and
 * ₹0 rows used to print a TAX INVOICE with a made-up number (ADM-06).
 */
/** A complimentary order completed by a full-waiver code (gateway 'promo_full_waiver'). */
export const isWaivedRow = (r: Pick<AdminInvoiceRow, "gateway">) => r.gateway === "promo_full_waiver";

export const hasTaxInvoice = (r: Pick<AdminInvoiceRow, "status" | "amountMinor"> & { flagOnly?: boolean }) => isPaidRow(r) && r.amountMinor > 0 && !r.flagOnly;

/** Can the admin open an invoice for this row? A college order has one when its seat batch holds a serial (even once refunded). */
export const hasInvoiceDoc = (r: Pick<AdminInvoiceRow, "status" | "amountMinor" | "invoiceBatchId"> & { flagOnly?: boolean }) =>
  r.invoiceBatchId !== undefined ? Boolean(r.invoiceBatchId) : hasTaxInvoice(r);

/** Statuses where the money reached us (a refund comes after it). Nothing else may show an invoice number. */
export const RECEIVED_STATUSES = new Set(["paid", "refunded", "partially_refunded"]);

/** The number shown in the table and searched: the stored serial, or the PDF's fallback for paid rows. */
export function displayInvoiceNumber(r: Pick<AdminInvoiceRow, "id" | "invoiceNumber" | "displayNumber" | "status" | "amountMinor" | "invoiceBatchId"> & { flagOnly?: boolean }, prefix: string): string | null {
  if (!RECEIVED_STATUSES.has(r.status)) return null;
  if (r.displayNumber) return r.displayNumber;
  if (r.invoiceNumber) return r.invoiceNumber;
  // A college order with no serial has no invoice yet: no stand-in number.
  if (r.invoiceBatchId !== undefined) return null;
  return hasTaxInvoice(r) ? `${prefix}-${r.id.slice(0, 8).toUpperCase()}` : null;
}

/** URL values of the Type filter and the PaymentKind each keeps. */
export const KIND_KEY: Record<string, PaymentKind> = { internship: "Internship", fulltime: "Full-time", mixed: "Mixed", pro: "Pro subscription", other: "Other" };
export const CHANNEL_KEY: Record<string, PaymentChannel> = { drive: "Drive", normal: "Normal", mixed: "Mixed" };

export type InvoiceFilters = {
  q: string;
  status: string;
  currency: string;
  /** "", "with", "without" */
  promo: string;
  /** One exact code (case-insensitive). */
  code: string;
  /** "", or one of PAID_BY. */
  paidBy: string;
  /** "", "code" or "other": which college route (with paidBy "college"). */
  collegeRoute: string;
  /** "", or "missing": a paid rupee fee with no state or PIN to tax it on. */
  address: string;
  /** Employer orders: "", or a key of KIND_KEY (what the payment is). */
  type: string;
  /** Employer orders: "", drive, normal or mixed (how its hires came). */
  channel: string;
  /** "", paid or pending (did the money arrive). */
  paid: string;
  from: string;
  to: string;
};

export function invoiceFilters(params: Record<string, string | undefined>): InvoiceFilters {
  const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  return {
    q: (params.q ?? "").trim(),
    status: params.status ?? "",
    currency: params.currency ?? "",
    promo: params.promo === "with" || params.promo === "without" ? params.promo : "",
    code: (params.code ?? "").trim(),
    paidBy: (PAID_BY as readonly string[]).includes(params.paidby ?? "") ? (params.paidby ?? "") : "",
    collegeRoute: params.collegeroute === "code" || params.collegeroute === "other" ? params.collegeroute : "",
    address: params.address === "missing" ? "missing" : "",
    type: params.type && params.type in KIND_KEY ? params.type : "",
    channel: params.channel && params.channel in CHANNEL_KEY ? params.channel : "",
    paid: params.paid === "paid" || params.paid === "pending" ? params.paid : "",
    from: date(params.from),
    to: date(params.to),
  };
}

/** `YYYY-MM-DD` bounds, inclusive; empty bounds are open. Compared in India time. */
export function inDateRange(at: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!at) return false;
  const t = new Date(at);
  if (Number.isNaN(t.getTime())) return false;
  const day = new Date(t.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return (!from || day >= from) && (!to || day <= to);
}

export function filterInvoiceRows(rows: AdminInvoiceRow[], f: InvoiceFilters, invoicePrefix: string): AdminInvoiceRow[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const code = f.code.toLowerCase();
  return rows.filter((r) => {
    if (words.length) {
      const hay = [
        r.orderId,
        r.paymentId ?? "",
        r.partyName,
        r.partyEmail,
        r.interns ?? "",
        r.promoCode ?? "",
        r.collegeName ?? "",
        displayInvoiceNumber(r, invoicePrefix) ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    if (f.status === "refunded") {
      if ((r.refundedMinor ?? 0) <= 0 && r.status !== "refunded" && r.status !== "partially_refunded") return false;
    } else if (f.status === "review") {
      if (!r.needsReview) return false;
    } else if (f.status === "paid" ? !isPaidRow(r) : f.status && r.status !== f.status) return false;
    if (f.currency && r.currency !== f.currency) return false;
    const promoApplied = Boolean(r.promoCode) || (r.discountMinor ?? 0) > 0;
    if (f.promo === "with" && !promoApplied) return false;
    if (f.promo === "without" && promoApplied) return false;
    if (code && (r.promoCode ?? "").toLowerCase() !== code) return false;
    if (f.paidBy && r.paidBy !== f.paidBy) return false;
    if (f.collegeRoute && (r.paidBy !== "college" || (r.collegeRoute ?? "other") !== f.collegeRoute)) return false;
    if (f.address === "missing" && !addressMissing(r)) return false;
    if (f.type && r.kind !== KIND_KEY[f.type]) return false;
    if (f.channel && r.channel !== CHANNEL_KEY[f.channel]) return false;
    if (f.paid && (r.paidState ?? (RECEIVED_STATUSES.has(r.status) ? "Paid" : "Pending")) !== (f.paid === "paid" ? "Paid" : "Pending")) return false;
    return inDateRange(r.paidAt ?? r.createdAt, f.from, f.to);
  });
}

/** Distinct promo codes, for the per-code filter. */
export function promoCodeOptions(rows: AdminInvoiceRow[]): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) {
    const c = r.promoCode?.trim();
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export function gatewayLabel(gateway: string | null | undefined): string {
  if (!gateway) return "-";
  const g = gateway.toLowerCase();
  return g === "razorpay" ? "Razorpay" : g === "free" ? "Free (100% code)" : g === "promo_full_waiver" ? "Complimentary (full waiver)" : g === "manual" ? "Manual" : g === "bank" ? "Bank transfer" : g === "upi" ? "UPI" : g === "cheque" ? "Cheque" : g === "credit" ? "Timesheet credit" : gateway;
}

/** Per-ledger wording and invoice details. */
export const INVOICE_KINDS = {
  employer: {
    party: "Company",
    noun: "orders",
    hrefBase: "/admin/companies",
    csv: "employer-orders",
    invoicePrefix: "INV",
    description: "Intern hiring services (per-hire charge and hourly engagement)",
    sac: undefined as string | undefined,
  },
  intern: {
    party: "Intern",
    noun: "payments",
    hrefBase: "/admin/interns",
    csv: "intern-invoices",
    invoicePrefix: "FT-INT",
    description: "Candidate activation: AI interview, talent profiling and placement guarantee as per terms",
    sac: "999293" as string | undefined,
  },
  // A college's drive seat orders (college_drive_orders): invoiced through the seat batch the paid order creates.
  college: {
    party: "College",
    noun: "orders",
    hrefBase: "/admin/colleges",
    csv: "college-orders",
    invoicePrefix: "FT-COL",
    description: "Findtern college seats",
    sac: "999293" as string | undefined,
  },
} as const;

export type InvoiceKind = keyof typeof INVOICE_KINDS;

/** Orders (every checkout, paid or not) or Invoices (one row per invoice) on the same ledger. */
export type InvoiceLayout = "orders" | "invoices";

export type InvoiceSort = "date" | "amount" | "party";

export function sortInvoiceRows(rows: AdminInvoiceRow[], key: InvoiceSort, dir: "asc" | "desc"): AdminInvoiceRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const when = (r: AdminInvoiceRow) => Date.parse(r.paidAt ?? r.createdAt ?? "") || 0;
  return [...rows].sort((a, b) => {
    const v =
      key === "amount" ? a.amountMinor - b.amountMinor : key === "party" ? a.partyName.localeCompare(b.partyName) : when(a) - when(b);
    return v * sign || when(b) - when(a);
  });
}
