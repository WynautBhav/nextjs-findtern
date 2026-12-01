import { acceptedLineCharge } from "../../accepted-charge.ts";
import type { GstSplit } from "../../gst.ts";
import { parseOffer } from "../../offer.ts";
import type { PerHireFeeSetting } from "../../per-hire-fee.ts";
import { isSettledStatus, orderRefunds } from "../../refund-accounting.ts";
import { filterCounts, filterSubscriptionRows, type StatusFilter, type SubscriptionRow } from "../../subscription/admin-list.ts";
import { addMoney, consolidateInr, NO_MONEY, type Money } from "../billing/currency.ts";
import { addGst, gstOf, NO_GST, type GstTotals } from "../gst-split.ts";
import { promoAuditOfRow, type AdminInvoiceRow } from "../invoice-rows.ts";
import { isMoneyReceived } from "../revenue.ts";
import type { PromoAudit } from "../payment-audit.ts";

/**
 * Finance > Employers, pure: the rows, filters, pill counts and tiles of the five views (payments, surplus, refunds,
 * pro, companies). The loaders (employers-load.ts) fetch; every rule is here, so a pill, a tile and its list agree.
 *
 * Filter values are the contract's (contract.ts FILTERS). A pill count is the length of the list that pill opens: the
 * other active filters stay applied, this one is swapped (`facets`). ₹ and $ are never added raw; a combined figure is
 * `consolidateInr` (₹100 = $1). Test employers are dropped by the loaders before anything here runs.
 */

export type Cur = "INR" | "USD";
export type EmployerFilters = { status?: string; type?: string; channel?: string; currency?: string; q?: string };

const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[]): T | "" => (allowed as readonly string[]).includes(v ?? "") ? (v as T) : "";
const VALUES = {
  status: ["pending", "completed"],
  type: ["internship", "fulltime"],
  channel: ["drive", "normal", "mixed"],
  currency: ["INR", "USD"],
} as const;

/** URL params to filters: a value the view does not know is dropped (no filter). `status` is view-specific, so it passes through for the view to check. */
export function parseEmployerFilters(p: Record<string, string | undefined>): EmployerFilters {
  return { status: p.status ?? "", type: oneOf(p.type, VALUES.type), channel: oneOf(p.channel, VALUES.channel), currency: oneOf(p.currency, VALUES.currency), q: (p.q ?? "").trim() };
}

const hasQ = (q: string | undefined, ...hay: (string | null | undefined)[]) => {
  const n = (q ?? "").trim().toLowerCase();
  return !n || hay.some((h) => (h ?? "").toLowerCase().includes(n));
};

/** `{ all, ...one count per value }` per dimension: the length of the list each pill opens, the other filters kept. */
function facets<R>(rows: readonly R[], f: EmployerFilters, filter: (rows: readonly R[], f: EmployerFilters) => R[], dims: Record<string, readonly string[]>): Record<string, Record<string, number>> {
  return Object.fromEntries(
    Object.entries(dims).map(([key, values]) => [key, { all: filter(rows, { ...f, [key]: "" }).length, ...Object.fromEntries(values.map((v) => [v, filter(rows, { ...f, [key]: v }).length])) }]),
  );
}

// ───────────────────────────── Hiring payments ─────────────────────────────

export type PaymentRow = {
  /** The order row (paid) or the accepted proposal (pending). */
  id: string;
  state: "paid" | "pending";
  employerId: string;
  company: string;
  /** Who the payment is for, by name (admin view; employers never see this before payment). */
  candidates: string;
  type: "internship" | "fulltime" | "mixed" | "other";
  channel: "drive" | "normal" | "mixed" | null;
  currency: Cur;
  /** Paid: what was charged, GST included. Pending: the upfront charge the offer asks. */
  amountMinor: number;
  refundedMinor: number;
  hiringFeeMinor: number | null;
  /** The GST inside `amountMinor` as charged: CGST + SGST (Rajasthan), IGST (other state), none for dollars. */
  gst: GstSplit;
  promo: PromoAudit | null;
  /** Paid rows only: where the invoice is (the order row id) and its number. */
  invoice: { orderRowId: string; number: string | null } | null;
  at: string | null;
};

const TYPE_OF = { Internship: "internship", "Full-time": "fulltime", Mixed: "mixed" } as const;
const CHANNEL_OF = { Drive: "drive", Normal: "normal", Mixed: "mixed" } as const;
const cur = (c: string | null | undefined): Cur => (String(c ?? "INR").toUpperCase() === "USD" ? "USD" : "INR");

/** An employer order whose money arrived, as a row; null for Pro and orders not paid. */
export function paidPaymentRow(r: AdminInvoiceRow): PaymentRow | null {
  // Pro has its own view. A paid order whose hire could not be read ("Other") is still employer money the overview
  // counts, so it is listed (type "other") rather than dropped, and this list adds up to the overview's figure.
  if (r.kind === "Pro subscription" || r.paidState !== "Paid") return null;
  const type = r.kind && r.kind in TYPE_OF ? TYPE_OF[r.kind as keyof typeof TYPE_OF] : "other";
  return {
    id: r.id,
    state: "paid",
    employerId: r.partyId,
    company: r.partyName,
    candidates: r.interns ?? "",
    type,
    channel: r.channel ? CHANNEL_OF[r.channel] : null,
    currency: cur(r.currency),
    amountMinor: r.amountMinor,
    refundedMinor: r.refundedMinor ?? 0,
    hiringFeeMinor: r.hiringFeeMinor ?? null,
    gst: gstOf(r.amountMinor, r.currency, r.buyer),
    promo: promoAuditOfRow(r),
    invoice: { orderRowId: r.id, number: r.displayNumber ?? r.invoiceNumber ?? null },
    at: r.paidAt ?? r.createdAt,
  };
}

/** An accepted offer still waiting on payment (scope.ts acceptedUnpaidWhere), priced as the checkout will (accepted-charge.ts). */
export function pendingPaymentRow(
  p: { id: string; employerId: string; company: string; candidate: string; driveId: string | null; offerDetails: unknown; currency: string | null; buyer: Parameters<typeof gstOf>[2]; at: string | null },
  feeSetting: PerHireFeeSetting | undefined,
): PaymentRow {
  const offer = parseOffer(p.offerDetails as never, p.currency as never);
  const charge = acceptedLineCharge(offer, "upfront", { feeSetting });
  const currency = cur(offer.currency);
  return {
    id: p.id,
    state: "pending",
    employerId: p.employerId,
    company: p.company,
    candidates: p.candidate,
    type: offer.fullTime ? "fulltime" : "internship",
    channel: p.driveId?.trim() ? "drive" : "normal",
    currency,
    amountMinor: Math.round(charge.totalMinor),
    refundedMinor: 0,
    hiringFeeMinor: charge.perHireMinor > 0 ? Math.round(charge.perHireMinor) : null,
    gst: gstOf(Math.round(charge.totalMinor), currency, p.buyer),
    promo: null,
    invoice: null,
    at: p.at,
  };
}

export function filterPayments(rows: readonly PaymentRow[], f: EmployerFilters): PaymentRow[] {
  return rows.filter(
    (r) =>
      (!f.status || (f.status === "pending" ? r.state === "pending" : f.status === "completed" ? r.state === "paid" : true)) &&
      (!f.type || r.type === f.type) &&
      (!f.channel || r.channel === f.channel) &&
      (!f.currency || r.currency === f.currency) &&
      hasQ(f.q, r.company, r.candidates),
  );
}

export const paymentFacets = (rows: readonly PaymentRow[], f: EmployerFilters) => facets(rows, f, filterPayments, VALUES);

export type PaymentsSummary = {
  paid: Money;
  pending: Money;
  refunded: Money;
  paidCombined: { minor: number; approx: boolean };
  pendingCombined: { minor: number; approx: boolean };
  gst: GstTotals;
  counts: { paid: number; pending: number; total: number };
};

/** The tiles over exactly the rows given (pass the filtered list so tiles match it). */
export function paymentsSummary(rows: readonly PaymentRow[]): PaymentsSummary {
  let paid = NO_MONEY, pending = NO_MONEY, refunded = NO_MONEY, gst = NO_GST;
  let nPaid = 0;
  for (const r of rows) {
    if (r.state === "paid") {
      paid = addMoney(paid, r.amountMinor, r.currency);
      refunded = addMoney(refunded, r.refundedMinor, r.currency);
      gst = addGst(gst, r.gst);
      nPaid++;
    } else pending = addMoney(pending, r.amountMinor, r.currency);
  }
  return { paid, pending, refunded, paidCombined: consolidateInr(paid), pendingCombined: consolidateInr(pending), gst, counts: { paid: nPaid, pending: rows.length - nPaid, total: rows.length } };
}

// ─────────────────────────── Timesheet surplus ───────────────────────────

type SurplusLike = { status: string; companyName: string; internName?: string; currency: string; amountMinor: number };
const SURPLUS_STATUS = ["pending", "rolled_over"] as const;

export function filterSurplus<R extends SurplusLike>(rows: readonly R[], f: EmployerFilters): R[] {
  return rows.filter((r) => (!f.status || r.status === f.status) && (!f.currency || r.currency === f.currency) && hasQ(f.q, r.companyName, r.internName));
}
export const surplusFacets = <R extends SurplusLike>(rows: readonly R[], f: EmployerFilters) => facets(rows, f, filterSurplus, { status: SURPLUS_STATUS, currency: VALUES.currency });

export function surplusSummary(rows: readonly SurplusLike[]) {
  const by = (s: string) => rows.filter((r) => r.status === s).reduce((m, r) => addMoney(m, r.amountMinor, r.currency), NO_MONEY);
  return { total: rows.reduce((m, r) => addMoney(m, r.amountMinor, r.currency), NO_MONEY), pending: by("pending"), rolledOver: by("rolled_over"), counts: { pending: rows.filter((r) => r.status === "pending").length, rolledOver: rows.filter((r) => r.status === "rolled_over").length, total: rows.length } };
}

// ───────────────────────────────── Refunds ─────────────────────────────────

type RefundLike = { employerId: string; companyName: string; currency: string; amountMinor: number };

export function filterRefunds<R extends RefundLike>(rows: readonly R[], f: EmployerFilters): R[] {
  return rows.filter((r) => (!f.currency || r.currency === f.currency) && hasQ(f.q, r.companyName));
}
export const refundFacets = <R extends RefundLike>(rows: readonly R[], f: EmployerFilters) => facets(rows, f, filterRefunds, { currency: VALUES.currency });

export function refundSummary(rows: readonly RefundLike[]) {
  return { total: rows.reduce((m, r) => addMoney(m, r.amountMinor, r.currency), NO_MONEY), count: rows.length, companies: new Set(rows.map((r) => r.employerId)).size };
}

// ──────────────────────────────── Findtern Pro ────────────────────────────────

const PRO_STATUS = ["active", "expiring", "renewals", "expired"] as const;
const proStatus = (s: string | undefined): StatusFilter => ((PRO_STATUS as readonly string[]).includes(s ?? "") ? (s as StatusFilter) : "all");

export function filterProRows(rows: readonly SubscriptionRow[], f: EmployerFilters, now: Date = new Date()): SubscriptionRow[] {
  return filterSubscriptionRows(rows, { status: proStatus(f.status), currency: f.currency, q: f.q, now });
}
export const proFacets = (rows: readonly SubscriptionRow[], f: EmployerFilters, now: Date = new Date()) =>
  facets(rows, f, (r, ff) => filterProRows(r, ff, now), { status: PRO_STATUS, currency: VALUES.currency });

/** Pro tiles: the pill counts (same filter, same rows) plus what the newest orders of the rows in view paid, per currency. */
export function proSummary(rows: readonly SubscriptionRow[], now: Date = new Date()) {
  const c = filterCounts(rows, now);
  const paid = rows.reduce((m, r) => (r.amountMinor ? addMoney(m, r.amountMinor, r.currency) : m), NO_MONEY);
  return { active: c.active, expiring: c.expiring, renewals: c.renewals, expired: c.expired, total: rows.length, paid, paidCombined: consolidateInr(paid) };
}

// ─────────────────────────────── By company ───────────────────────────────

type OrderLike = { employerId: string; status: string; gateway?: string | null; amountMinor: number; currency: string; raw: unknown };
export type CompanyRow = {
  employerId: string;
  company: string;
  paid: Money;
  combinedMinor: number;
  refunded: Money;
  dues: Money;
  /** The currency (or currencies) the company pays in: what it has paid, else what it owes. */
  currencies: Cur[];
  orders: number;
};

/**
 * One row per company with money on it: received orders (a waiver moved no money), refunds on them (`orderRefunds`, the
 * ledger's figure) and what it still owes (`dues`, the Companies screen's `companyMoney.amountLeft`). No money, no row.
 */
export function buildCompanyRows(i: { employers: readonly { id: string; name: string | null }[]; payments: readonly OrderLike[]; dues: ReadonlyMap<string, Money> }): CompanyRow[] {
  const rows: CompanyRow[] = [];
  for (const e of i.employers) {
    const received = i.payments.filter((p) => p.employerId === e.id && isSettledStatus(p.status) && isMoneyReceived(p) && p.amountMinor > 0);
    const paid = received.reduce((m, p) => addMoney(m, p.amountMinor, p.currency), NO_MONEY);
    const refunded = received.reduce((m, p) => addMoney(m, orderRefunds(p).refundedMinor, p.currency), NO_MONEY);
    const dues = i.dues.get(e.id) ?? NO_MONEY;
    const inOwn = paid.inr + paid.usd > 0 ? paid : dues;
    const currencies: Cur[] = [...(inOwn.inr > 0 ? (["INR"] as const) : []), ...(inOwn.usd > 0 ? (["USD"] as const) : [])];
    if (received.length === 0 && currencies.length === 0 && refunded.inr + refunded.usd === 0) continue;
    rows.push({ employerId: e.id, company: e.name?.trim() || "Unknown employer", paid, combinedMinor: consolidateInr(paid).minor, refunded, dues, currencies, orders: received.length });
  }
  return rows.sort((a, b) => b.combinedMinor - a.combinedMinor || a.company.localeCompare(b.company));
}

export function filterCompanies(rows: readonly CompanyRow[], f: EmployerFilters): CompanyRow[] {
  return rows.filter((r) => (!f.currency || r.currencies.includes(f.currency as Cur)) && hasQ(f.q, r.company));
}
export const companyFacets = (rows: readonly CompanyRow[], f: EmployerFilters) => facets(rows, f, filterCompanies, { currency: VALUES.currency });

export function companiesSummary(rows: readonly CompanyRow[]) {
  const sum = (pick: (r: CompanyRow) => Money): Money => rows.reduce((m, r) => ({ inr: m.inr + pick(r).inr, usd: m.usd + pick(r).usd }), NO_MONEY);
  const paid = sum((r) => r.paid);
  return { paid, paidCombined: consolidateInr(paid), refunded: sum((r) => r.refunded), dues: sum((r) => r.dues), companies: rows.length };
}
