import { isSubscriptionOrderRaw, subscriptionState, type SubscriptionConfig, type SubscriptionOverride, type SubscriptionState } from "../employer-subscription.ts";
import { csvFilename, toCsv, type CsvColumn } from "../admin/csv.ts";
import { isReceipt } from "../admin/revenue.ts";
import { isSettledStatus, orderRefunds } from "../refund-accounting.ts";
import { gstOf, gstTaxMinor, sumGst, type GstTotals } from "../admin/gst-split.ts";
import { promoAudit } from "../admin/payment-audit.ts";
import { paymentPromo } from "../admin/payment-promo.ts";
import { invoiceBuyerOf, type LiveEmployerBuyer } from "../invoice-buyer.ts";
import { renewalOf } from "./renewal.ts";

/**
 * The admin Subscriptions list, pure: one row per employer that has bought or been granted Findtern Pro, built
 * from their paid subscription orders and their admin override. No database here (`admin-list-load.ts` reads it).
 */

export const STATUS_FILTERS = ["all", "active", "expiring", "renewals", "expired", "revoked"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export type SubscriptionSource = "paid" | "promo" | "manual";

export const STATUS_FILTER_LABELS: Record<StatusFilter, string> = {
  all: "All",
  active: "Active",
  expiring: "Expiring (30 days or less)",
  renewals: "Renewals due",
  expired: "Expired",
  revoked: "Revoked",
};
export const SOURCE_LABELS: Record<SubscriptionSource, string> = { paid: "Paid", promo: "Promo code", manual: "Manual grant" };

export type SubscriptionPaymentInput = {
  id: string;
  employerId: string;
  orderId: string;
  gateway: string | null;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: Date | null;
  raw: unknown;
  /** The GST invoice number, assigned when the order settled; null for a waived order (nothing was billed). */
  invoiceNumber?: string | null;
};
/** The company's profile: its state (or GSTIN, PIN, country) is the place of supply of every Pro order it pays, unless the order froze its own buyer. */
export type EmployerInput = { id: string; name: string | null; companyEmail: string | null; gstNumber?: string | null; state?: string | null; country?: string | null; city?: string | null; billingPincode?: string | null };

const liveBuyerOf = (e: EmployerInput | undefined): LiveEmployerBuyer => ({ companyName: e?.name, companyEmail: e?.companyEmail, gstNumber: e?.gstNumber, state: e?.state, country: e?.country, city: e?.city, billingPincode: e?.billingPincode });
const buyerFor = (p: Pick<SubscriptionPaymentInput, "raw">, e: EmployerInput | undefined) => invoiceBuyerOf(p.raw, liveBuyerOf(e));

export type SubscriptionRow = {
  employerId: string;
  company: string;
  email: string;
  status: SubscriptionState["status"];
  active: boolean;
  startedAt: string | null;
  endsAt: string | null;
  daysLeft: number | null;
  source: SubscriptionSource | null;
  amountMinor: number | null;
  /** What the newest order paid without GST, and the GST on it (same currency); 0 for a waived order, null for a manual grant. */
  feeExGstMinor: number | null;
  gstMinor: number | null;
  /** The GST above split as it was charged: CGST + SGST for a Rajasthan company, IGST elsewhere, none in dollars; null with `gstMinor`. */
  cgstMinor?: number | null;
  sgstMinor?: number | null;
  igstMinor?: number | null;
  /** The promo code on the newest order (name), its discount and the percent it took off; null when none. */
  promoCode?: string | null;
  discountMinor?: number;
  discountPercent?: number | null;
  currency: string | null;
  /** The newest subscription order's row id (links to the order in Orders); null for a pure manual grant. */
  paymentRowId: string | null;
  orderRef: string | null;
  note: string;
  revokedAt: string | null;
  /**
   * The newest Pro payment as it was charged, kept even when a later manual grant sets the end date (the fields above then
   * read "manual"): Billing › Employers › Findtern Pro shows its GST and currency on every row. Null with no payment.
   */
  /** Every Pro invoice this company was billed (renewals add one each), newest first: Billing › Employers › Findtern Pro views and downloads them. */
  invoices?: { paymentId: string; number: string; paidAt: string | null; amountMinor: number; currency: string }[];
  lastPayment?: { amountMinor: number; exGstMinor: number; gstMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number; currency: string } | null;
};

const isWaived = (p: { gateway: string | null }) => p.gateway === "promo_full_waiver";

/**
 * One order's money without GST. INR carries the 18% GST inside what was paid (the buyer is in India: the order is in INR);
 * USD is an export with none. A waived or zero order moved no money, so it is 0 and 0.
 */
export function paymentExGst(p: { gateway: string | null; amountMinor: number; currency: string; raw?: unknown }, employer?: EmployerInput): { exGstMinor: number; gstMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number } {
  if (!isReceipt(p)) return { exGstMinor: 0, gstMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0 };
  // The buyer is the order's frozen one, else the company's profile; a state we cannot read is IGST (the safe default).
  const split = gstOf(p.amountMinor, p.currency, buyerFor({ raw: p.raw }, employer));
  return { exGstMinor: split.baseMinor, gstMinor: gstTaxMinor(split), cgstMinor: split.cgstMinor, sgstMinor: split.sgstMinor, igstMinor: split.igstMinor };
}

/** `status` as the list filters know it ("none" cannot occur: every listed employer has a payment or an override). */
export function buildSubscriptionRows(i: {
  employers: readonly EmployerInput[];
  payments: readonly SubscriptionPaymentInput[];
  overrides: Readonly<Record<string, SubscriptionOverride>>;
  config: SubscriptionConfig;
  now: Date;
}): SubscriptionRow[] {
  // The list shows what each employer really holds; the on/off switch is a banner on the page, not a reason to hide rows.
  const config: SubscriptionConfig = { ...i.config, enabled: true };
  const byEmployer = new Map<string, SubscriptionPaymentInput[]>();
  for (const p of i.payments) {
    if (p.status !== "paid" || !isSubscriptionOrderRaw(p.raw)) continue;
    byEmployer.set(p.employerId, [...(byEmployer.get(p.employerId) ?? []), p]);
  }
  const ids = new Set<string>([...byEmployer.keys(), ...Object.keys(i.overrides)]);
  const employerOf = new Map(i.employers.map((e) => [e.id, e]));
  const rows: SubscriptionRow[] = [];
  for (const employerId of ids) {
    const payments = (byEmployer.get(employerId) ?? []).slice().sort((a, b) => (a.paidAt?.getTime() ?? 0) - (b.paidAt?.getTime() ?? 0));
    const override = i.overrides[employerId];
    const state = subscriptionState({ payments, override, now: i.now, config });
    const revokedAtMs = override?.revokedAt && Date.parse(override.revokedAt) <= i.now.getTime() ? Date.parse(override.revokedAt) : null;
    const counting = payments.filter((p) => p.paidAt && (revokedAtMs === null || p.paidAt.getTime() > revokedAtMs));
    const latest = counting[counting.length - 1] ?? payments[payments.length - 1] ?? null;
    const grantInForce =
      !!override?.grantedUntil && (revokedAtMs === null || (!!override.grantedAt && Date.parse(override.grantedAt) > revokedAtMs));
    // The grant is the source when it is what sets the end date (it reaches past every payment's period).
    const grantSetsEnd = grantInForce && !!state.endsAt && Date.parse(override!.grantedUntil!) >= Date.parse(state.endsAt) - 1;
    const source: SubscriptionSource | null = grantSetsEnd || (!latest && grantInForce) ? "manual" : latest ? (isWaived(latest) ? "promo" : "paid") : null;
    const startedMs = counting[0]?.paidAt?.getTime() ?? (grantInForce && override?.grantedAt ? Date.parse(override.grantedAt) : null);
    const e = employerOf.get(employerId);
    const fee = source === "manual" || !latest ? null : paymentExGst(latest, e);
    const lastFee = latest ? paymentExGst(latest, e) : null;
    const promo = source === "manual" || !latest ? null : paymentPromo(latest.raw, undefined, latest.amountMinor);
    const audit = latest && promo ? promoAudit({ code: promo.code, discountMinor: promo.discountMinor, amountMinor: latest.amountMinor }) : null;
    rows.push({
      employerId,
      company: e?.name?.trim() || "Unknown company",
      email: e?.companyEmail?.trim() || "",
      status: state.status,
      active: state.active,
      startedAt: startedMs !== null ? new Date(startedMs).toISOString() : null,
      endsAt: state.endsAt,
      daysLeft: state.daysLeft,
      source,
      amountMinor: source === "manual" || !latest ? null : latest.amountMinor,
      feeExGstMinor: fee?.exGstMinor ?? null,
      gstMinor: fee?.gstMinor ?? null,
      cgstMinor: fee?.cgstMinor ?? null,
      sgstMinor: fee?.sgstMinor ?? null,
      igstMinor: fee?.igstMinor ?? null,
      promoCode: audit?.codeLabel ?? null,
      discountMinor: audit?.discountMinor ?? 0,
      discountPercent: audit?.discountPercent ?? null,
      currency: source === "manual" || !latest ? null : latest.currency,
      paymentRowId: latest?.id ?? null,
      orderRef: latest?.orderId ?? null,
      note: override?.note ?? "",
      revokedAt: override?.revokedAt ?? null,
      invoices: payments
        .filter((p) => !!p.invoiceNumber)
        .map((p) => ({ paymentId: p.id, number: p.invoiceNumber!, paidAt: p.paidAt ? p.paidAt.toISOString() : null, amountMinor: p.amountMinor, currency: p.currency }))
        .reverse(),
      lastPayment:
        latest && lastFee
          ? { amountMinor: latest.amountMinor, exGstMinor: lastFee.exGstMinor, gstMinor: lastFee.gstMinor ?? 0, cgstMinor: lastFee.cgstMinor ?? 0, sgstMinor: lastFee.sgstMinor ?? 0, igstMinor: lastFee.igstMinor ?? 0, currency: latest.currency }
          : null,
    });
  }
  // Soonest to end first among the live ones, then the rest by company: what needs a look is on top.
  const rank = (r: SubscriptionRow) => (r.active ? 0 : r.status === "expired" ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b) || (a.endsAt ?? "9").localeCompare(b.endsAt ?? "9") || a.company.localeCompare(b.company));
}

/** `?currency=` is INR or USD; anything else is no filter. */
export const parseCurrency = (v: string | null | undefined): "INR" | "USD" | "" => (v === "INR" || v === "USD" ? v : "");

export function parseStatusFilter(v: string | null | undefined): StatusFilter {
  return (STATUS_FILTERS as readonly string[]).includes(v ?? "") ? (v as StatusFilter) : "all";
}

/** "Active" counts everything with access (including the ones about to end); "Expiring" is the 30-day subset. */
export function filterSubscriptionRows(rows: readonly SubscriptionRow[], f: { status: StatusFilter; q?: string | null; currency?: string | null; now?: Date }): SubscriptionRow[] {
  const q = (f.q ?? "").trim().toLowerCase();
  const now = f.now ?? new Date();
  return rows.filter((r) => {
    if (f.status === "renewals" && !renewalOf(r, now)) return false;
    if (f.currency && r.currency !== f.currency) return false;
    if (f.status === "active" && !r.active) return false;
    if (f.status === "expiring" && r.status !== "expiring") return false;
    if ((f.status === "expired" || f.status === "revoked") && r.status !== f.status) return false;
    return !q || r.company.toLowerCase().includes(q) || r.email.toLowerCase().includes(q);
  });
}

export function filterCounts(rows: readonly SubscriptionRow[], now: Date = new Date()): Record<StatusFilter, number> {
  return Object.fromEntries(STATUS_FILTERS.map((s) => [s, filterSubscriptionRows(rows, { status: s, now }).length])) as Record<StatusFilter, number>;
}

export type SubscriptionSummary = {
  active: number;
  expiring: number;
  expired: number;
  renewals: number;
  /** Subscription money received, without GST and the GST on top, per currency (never added across currencies). */
  revenue: Record<string, { exGstMinor: number; gstMinor: number }>;
  /** The GST inside those rupee orders by segment (CGST, SGST, IGST), each on the company's own state; dollar orders add none. */
  gst: GstTotals;
};

/**
 * The page's tiles. The counts are the tab counts (same filter, same rows); revenue is every settled subscription order,
 * not only each company's newest, net of refunds (what Findtern kept), and never the internal test employer's.
 */
export function subscriptionSummary(
  rows: readonly SubscriptionRow[],
  payments: readonly SubscriptionPaymentInput[],
  now: Date = new Date(),
  employers: readonly EmployerInput[] = [],
  testEmployerIds: ReadonlySet<string> = new Set(),
): SubscriptionSummary {
  const counts = filterCounts(rows, now);
  const revenue: SubscriptionSummary["revenue"] = {};
  const employerOf = new Map(employers.map((e) => [e.id, e]));
  const splits = [];
  for (const p of payments) {
    if (!isSettledStatus(p.status) || testEmployerIds.has(p.employerId) || !isSubscriptionOrderRaw(p.raw) || !isReceipt(p)) continue;
    const kept = { ...p, amountMinor: orderRefunds(p).netMinor };
    if (kept.amountMinor <= 0) continue;
    splits.push(gstOf(kept.amountMinor, p.currency, buyerFor(p, employerOf.get(p.employerId))));
    const { exGstMinor, gstMinor } = paymentExGst(kept, employerOf.get(p.employerId));
    const cur = (revenue[p.currency] ??= { exGstMinor: 0, gstMinor: 0 });
    cur.exGstMinor += exGstMinor;
    cur.gstMinor += gstMinor;
  }
  return { active: counts.active, expiring: counts.expiring, expired: counts.expired, renewals: counts.renewals, revenue, gst: sumGst(splits) };
}

const ist = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10) : "");

const CSV_COLUMNS: CsvColumn<SubscriptionRow>[] = [
  { header: "Company", value: (r) => r.company },
  { header: "Email", value: (r) => r.email },
  { header: "Plan", value: () => "Findtern Pro" },
  { header: "Status", value: (r) => r.status },
  { header: "Started (IST)", value: (r) => ist(r.startedAt) },
  { header: "Ends (IST)", value: (r) => ist(r.endsAt) },
  { header: "Days left", value: (r) => r.daysLeft },
  { header: "Source", value: (r) => (r.source ? SOURCE_LABELS[r.source] : "") },
  { header: "Amount paid (incl. GST)", value: (r) => (r.amountMinor === null ? "" : (r.amountMinor / 100).toFixed(2)) },
  { header: "Fee ex-GST", value: (r) => (r.feeExGstMinor === null ? "" : (r.feeExGstMinor / 100).toFixed(2)) },
  { header: "GST", value: (r) => (r.gstMinor === null ? "" : (r.gstMinor / 100).toFixed(2)) },
  { header: "Currency", value: (r) => r.currency ?? "" },
  { header: "Order", value: (r) => r.orderRef ?? "" },
  { header: "Note", value: (r) => r.note },
  // Wave 2, last so the old positions hold: the GST split and the promo audit.
  { header: "CGST", value: (r) => (r.cgstMinor == null ? "" : (r.cgstMinor / 100).toFixed(2)) },
  { header: "SGST", value: (r) => (r.sgstMinor == null ? "" : (r.sgstMinor / 100).toFixed(2)) },
  { header: "IGST", value: (r) => (r.igstMinor == null ? "" : (r.igstMinor / 100).toFixed(2)) },
  { header: "GST type", value: (r) => (r.gstMinor === null ? "" : r.currency === "USD" ? "Export" : (r.cgstMinor ?? 0) > 0 ? "CGST + SGST" : "IGST") },
  { header: "Code applied", value: (r) => r.promoCode ?? "" },
  { header: "Discount %", value: (r) => (r.discountPercent == null ? "" : r.discountPercent) },
  { header: "Discount", value: (r) => (r.source === "manual" ? "" : ((r.discountMinor ?? 0) / 100).toFixed(2)) },
  { header: "Net payable", value: (r) => (r.amountMinor === null ? "" : (r.amountMinor / 100).toFixed(2)) },
];

export function subscriptionsCsv(rows: readonly SubscriptionRow[]): string {
  return toCsv([...rows], CSV_COLUMNS);
}
export { csvFilename };
