import { frozenAddress, type GstSplit } from "../../gst.ts";
import { invoiceBuyerOf } from "../../invoice-buyer.ts";
import { csvCell } from "../csv.ts";
import { gstCsvCells, gstOf, type RowBuyer } from "../gst-split.ts";
import { promoAudit, promoCsvCells, type PromoAudit, type PromoTerms } from "../payment-audit.ts";
import { paymentFeeMinor, paymentPromo } from "../payment-promo.ts";
import { CHANNEL_KEY, KIND_KEY } from "../invoice-rows.ts";
import type { PaymentMeta } from "../payment-kind.ts";

/**
 * Transactions ledger, pure part: which tab and filters the URL asks for, how a stored status reads, and the CSV.
 * The page, the list query (load.ts) and the export route all read the URL through `parseTxFilters`, so the file is
 * the population on screen.
 */

export const TX_VIEWS = ["all", "employer", "intern", "college", "payouts"] as const;
export type TxView = (typeof TX_VIEWS)[number];

/** Where a row comes from: three kinds of money in, one of money out. */
export type TxSource = "employer" | "intern" | "college" | "payout";

const TAB_SOURCES: Record<Exclude<TxView, "all">, TxSource[]> = {
  employer: ["employer"],
  intern: ["intern"],
  college: ["college"],
  payouts: ["payout"],
};
const PAYMENT_SOURCES: TxSource[] = ["employer", "intern", "college"];

/** `?view=` picks the tab. `?source=intern|college|employer` is the old link form and still lands on that tab. */
export function parseView(params: Record<string, string | undefined>): TxView {
  const view = TX_VIEWS.find((v) => v === params.view);
  if (view) return view;
  return (["employer", "intern", "college"] as const).find((s) => s === params.source) ?? "all";
}

/** Sources a tab reads. `src` (the Source filter) narrows the All tab only; it means nothing on a tab that is one source. */
export function viewSources(view: TxView, src = ""): TxSource[] {
  if (view !== "all") return TAB_SOURCES[view];
  const only = PAYMENT_SOURCES.find((s) => s === src);
  return only ? [only] : PAYMENT_SOURCES;
}

/** The old three-way status: stored statuses grouped the way the old Transactions page filtered them. */
export const STATUS_GROUPS = {
  completed: ["paid", "refunded", "partially_refunded"],
  pending: ["created", "pending", "requested"],
  failed: ["failed", "cancelled", "void", "rejected"],
} as const;
export type StatusGroup = keyof typeof STATUS_GROUPS;

export function statusGroup(status: string): StatusGroup | null {
  const s = status.toLowerCase();
  return (Object.keys(STATUS_GROUPS) as StatusGroup[]).find((g) => (STATUS_GROUPS[g] as readonly string[]).includes(s)) ?? null;
}

/** The badge text: a paid row reads "Completed" (the old word); every other status reads as stored, humanized. */
export function txStatusLabel(status: string): string {
  const s = status.toLowerCase();
  if (s === "paid") return "Completed";
  const words = s.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type TxSortKey = "date" | "amount" | "company";
export const TX_SORT_KEYS: readonly TxSortKey[] = ["date", "amount", "company"];

export type TxFilters = {
  q: string;
  company: string;
  /** "", INR or USD. */
  currency: "" | "INR" | "USD";
  /** The Source filter (All tab): "", employer, intern, college. */
  src: "" | "employer" | "intern" | "college";
  status: "" | StatusGroup;
  /** Employer payments: "", or a key of KIND_KEY (what the payment is). */
  type: string;
  /** Employer payments: "", drive, normal or mixed (how its hires came). */
  channel: string;
  /** "", paid (the money arrived) or pending. */
  paid: "" | "paid" | "pending";
  /** `YYYY-MM-DD`, India days, both inclusive; "" is open. */
  from: string;
  to: string;
  sort: { key: TxSortKey; dir: "asc" | "desc" };
};

export function parseTxFilters(params: Record<string, string | undefined>): TxFilters {
  const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
  const currency = (params.currency ?? "").toUpperCase();
  const sortKey = TX_SORT_KEYS.find((k) => k === params.sort);
  return {
    q: (params.q ?? "").trim(),
    company: (params.company ?? "").trim(),
    currency: currency === "INR" || currency === "USD" ? currency : "",
    src: (["employer", "intern", "college"] as const).find((s) => s === params.src) ?? "",
    status: (Object.keys(STATUS_GROUPS) as StatusGroup[]).find((g) => g === params.status) ?? "",
    type: params.type && params.type in KIND_KEY ? params.type : "",
    channel: params.channel && params.channel in CHANNEL_KEY ? params.channel : "",
    paid: params.paid === "paid" || params.paid === "pending" ? params.paid : "",
    from: day(params.from),
    to: day(params.to),
    sort: sortKey ? { key: sortKey, dir: params.dir === "asc" ? "asc" : "desc" } : { key: "date", dir: "desc" },
  };
}

/** One ledger row, as the list query returns it. */
export type TxRow = {
  source: TxSource;
  id: string;
  /** Order id (payments), batch id (college seats) or payout id. */
  txId: string;
  /** Gateway payment id, bank reference or UTR; "" when none yet. */
  reference: string;
  /** When it counts from: paid, else created. */
  at: Date | null;
  amountMinor: number;
  currency: string;
  status: string;
  /** razorpay / free / manual (payments), bank / upi / cheque (seats), the payout method. */
  method: string | null;
  description: string;
  /** Company or college; null for an intern's own payment. */
  company: string | null;
  companyId: string | null;
  /** The intern (intern fees and payouts). */
  person: string | null;
  email: string | null;
  /** The person's or company's phone, "+91 98765 43210"; null when none. */
  phone?: string | null;
  invoiceNumber: string | null;
  /** Payout kind (stipend or completion bonus). */
  detail: string | null;
  /** The payment's own record: refunds and review flags (employer), the frozen address and promo (intern), the promo code. */
  raw: Record<string, unknown> | null;
  /** Intern fees: the onboarding row's `payment` (legacy keeps the code and discount there). */
  fallback?: Record<string, unknown> | null;
  /** Who is taxed: the invoice's frozen buyer (`txBuyer`); null for a payout. */
  buyer?: RowBuyer | null;
  /** The promo code's own row, when the payment used one that still exists. */
  promoTerms?: PromoTerms | null;
  /** Employer payments: what it is, how its hires came, whether the money arrived (lib/admin/payment-kind). */
  meta?: PaymentMeta | null;
};

/** The profile columns the list query joins, per source, before they are resolved to a buyer. */
export type TxBuyerCols = { gstin: string | null; state: string | null; pincode: string | null; country: string | null };

/**
 * The buyer a payment is taxed on, from what is frozen on it: an employer's invoice snapshot (today's profile only for
 * orders from before it), an intern's state and PIN frozen at checkout (the profile only for old rows), a college's GSTIN
 * and state. A payout is money out: no buyer.
 */
export function txBuyer(r: Pick<TxRow, "source" | "raw">, cols: TxBuyerCols): RowBuyer | null {
  if (r.source === "employer") {
    const b = invoiceBuyerOf(r.raw, { gstNumber: cols.gstin, state: cols.state, country: cols.country, billingPincode: cols.pincode });
    return { gstin: b.gstin, state: b.state, pincode: b.pincode, country: b.country };
  }
  if (r.source === "intern") return frozenAddress(r.raw, { state: cols.state, pincode: cols.pincode });
  if (r.source === "college") return { gstin: cols.gstin, state: cols.state, country: "India" };
  return null;
}

/** CGST / SGST / IGST of a money-in row on its own buyer (an export in dollars); null for a payout. */
export const txGst = (r: Pick<TxRow, "source" | "amountMinor" | "currency" | "buyer">): GstSplit | null =>
  r.source === "payout" ? null : gstOf(r.amountMinor, r.currency, r.buyer);

/** Code applied, discount percent and amount, net payable of a payment; null for a payout and for college seats (no promo). */
export function txAudit(r: Pick<TxRow, "source" | "amountMinor" | "raw" | "fallback" | "promoTerms">): PromoAudit | null {
  if (r.source === "payout" || r.source === "college") return null;
  const p = paymentPromo(r.raw, r.fallback ?? undefined, r.amountMinor);
  return promoAudit({ code: p.code, discountMinor: p.discountMinor, amountMinor: r.amountMinor, collegePromo: r.raw?.collegePromo === true, terms: r.promoTerms, feeMinor: r.source === "employer" ? paymentFeeMinor(r.raw) : 0 });
}

export const txType = (r: Pick<TxRow, "source">): "credit" | "debit" => (r.source === "payout" ? "debit" : "credit");

/** Total transactions = the payment records (money in), whatever their status. Payouts are money out and count apart. */
export function totalTransactions(counts: Record<TxSource, number>): number {
  return counts.employer + counts.intern + counts.college;
}

/** "01", "02" ... continuing across pages. */
export function rowNumber(index: number, offset: number): string {
  return String(offset + index + 1).padStart(2, "0");
}

const IST = "Asia/Kolkata";
const istDate = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: IST, day: "2-digit", month: "2-digit", year: "numeric" });
const istTime = (d: Date) => d.toLocaleTimeString("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });

function extraCells(r: TxRow): string[] {
  const g = txGst(r);
  const a = txAudit(r);
  const gc = g ? gstCsvCells(g) : null;
  const pc = a ? promoCsvCells(a) : null;
  return [r.meta?.kind ?? "", r.meta?.channel ?? "", r.meta?.paidState ?? "", gc?.cgst ?? "", gc?.sgst ?? "", gc?.igst ?? "", gc?.total ?? "", gc?.type ?? "", pc?.code ?? "", pc?.percent ?? "", pc?.discount ?? "", pc?.net ?? ""];
}

/** The export: the old page's columns and order, filtered rows only. Amounts in major units; date and time in India. */
export function txCsv(rows: TxRow[]): string {
  // The old page's columns first; what wave 2 added (type, channel, GST split, promo audit) follows.
  const header = ["id", "date", "time", "description", "companyName", "internName", "type", "amount", "currency", "status", "paymentMethod", "referenceId", "source", "createdAt", "paymentType", "channel", "paidState", "cgst", "sgst", "igst", "totalGst", "gstType", "codeApplied", "discountPercent", "discount", "netPayable"];
  const body = rows.map((r) =>
    [
      r.txId,
      r.at ? istDate(r.at) : "",
      r.at ? istTime(r.at) : "",
      r.description,
      r.company ?? "",
      r.source === "intern" || r.source === "payout" ? (r.person ?? "") : "",
      txType(r),
      r.amountMinor / 100,
      r.currency,
      statusGroup(r.status) ?? r.status,
      (r.method ?? "").toUpperCase(),
      r.reference,
      r.source,
      r.at ? r.at.toISOString() : "",
      ...extraCells(r),
    ]
      .map(csvCell)
      .join(","),
  );
  // Same shape as lib/admin/csv toCsv: BOM for Excel, CRLF rows.
  return `﻿${[header.join(","), ...body].join("\r\n")}\r\n`;
}
