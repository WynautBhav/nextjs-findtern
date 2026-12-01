import type { GstSplit } from "../../gst.ts";
import { bonusAmountMinor } from "../../completion-bonus.ts";
import type { CompletionBonusBands } from "../../pricing-config.ts";
import type { GuaranteeRefundStatus, GuaranteeRefundTarget } from "../../guarantee-refund.ts";
import { bonusBandLabel, bonusStatusOf, type BonusRow, type BonusStatus } from "../completion-bonus-rows.ts";
import type { GuaranteeRefundRow } from "../guarantee-refunds.ts";
import { displayInvoiceNumber, gstOfRow, hasInvoiceDoc, isPaidRow, promoAuditOfRow, type AdminInvoiceRow, type CollegeRoute, type PaidBy } from "../invoice-rows.ts";
import type { PromoAudit } from "../payment-audit.ts";
import { candidateInrMinor } from "./candidate-money.ts";
import { FILTERS } from "./contract.ts";

/**
 * The Candidates section's list data, pure (no DB, no React): the filters a URL may carry, the stable row type of each
 * view, and one engine that filters, searches, pages and counts every view the same way, so a pill's badge is always the
 * number of rows its list shows. Everything here is ₹ (candidates never see a dollar): a dollar-sourced amount goes
 * through `candidateInrMinor`. The loaders (candidates-load.ts) only read the database and call these.
 */

export type CandidateRoute = keyof typeof FILTERS.route;
export type CandidateStatus = keyof typeof FILTERS.status;
export type CandidateFilters = { route?: CandidateRoute; status?: CandidateStatus; q: string };
export type PageSlice = { offset: number; perPage: number };

export function parseCandidateFilters(params: Record<string, string | undefined>): CandidateFilters {
  const f: CandidateFilters = { q: (params.q ?? "").replaceAll("\u0000", "").trim() };
  if (params.route && params.route in FILTERS.route) f.route = params.route as CandidateRoute;
  if (params.status && params.status in FILTERS.status) f.status = params.status as CandidateStatus;
  return f;
}

/** Pill counts per filter key and value, each read with every other filter applied (so the pill opens exactly that many rows). */
export type Pills = Partial<Record<"route" | "status", Record<string, number>>>;
export type ViewSummary = {
  /** Rows in the view before any filter. */
  all: number;
  pills: Pills;
  /** ₹ over the filtered rows: "completed" rows and "pending" rows (what is still to move). */
  completedMinor: number;
  pendingMinor: number;
};
export type ViewResult<R> = { rows: R[]; total: number; summary: ViewSummary };

type Key = "route" | "status";
type Spec<R> = { facets: Partial<Record<Key, (r: R) => string | readonly string[] | null>>; statusValues?: readonly string[]; text: (r: R) => string; minor: (r: R) => number };

/** A row's facet value can be one value or several (a due guarantee refund is both "pending" and "due"). */
const has = (v: string | readonly string[] | null, want: string) => (Array.isArray(v) ? v.includes(want) : v === want);

function view<R>(rows: readonly R[], f: CandidateFilters, page: PageSlice, spec: Spec<R>): ViewResult<R> {
  const keep = (r: R, over: Partial<CandidateFilters> = {}) => {
    const g = { ...f, ...over };
    const words = g.q.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hay = spec.text(r).toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return (["route", "status"] as const).every((k) => !g[k] || !spec.facets[k] || has(spec.facets[k]!(r), g[k]!));
  };
  const kept = rows.filter((r) => keep(r));
  const pills: Pills = {};
  for (const k of Object.keys(spec.facets) as Key[]) {
    // "Due now" is a guarantee-refund pill only; other views offer Pending / Completed.
    const values = k === "status" ? (spec.statusValues ?? ["pending", "completed"]) : Object.keys(FILTERS[k]);
    pills[k] = Object.fromEntries(values.map((v) => [v, rows.filter((r) => keep(r, { [k]: v as never })).length]));
  }
  const status = spec.facets.status;
  const sum = (s: string) => kept.reduce((n, r) => (status && has(status(r), s) ? n + spec.minor(r) : n), 0);
  return {
    rows: kept.slice(page.offset, page.offset + page.perPage),
    total: kept.length,
    summary: { all: rows.length, pills, completedMinor: sum("completed"), pendingMinor: sum("pending") },
  };
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const name = (n: string | null | undefined, fallback: string) => (n ?? "").trim() || fallback;

/* ── Activation fees ─────────────────────────────────────────────────── */

export type FeeRow = {
  id: string;
  internId: string;
  internName: string;
  email: string;
  orderId: string;
  paymentId: string | null;
  gateway: string | null;
  /** Who covered it, as the route pills say: Full fee / Promo code (waivers included) / College code (any college route). Null: not settled. */
  route: CandidateRoute | null;
  paidBy: PaidBy | null;
  collegeName: string | null;
  collegeRoute: CollegeRoute | null;
  /** completed = paid; pending = every other stored status (checkout started, failed). */
  status: CandidateStatus;
  rawStatus: string;
  /** What was paid, GST included, ₹. */
  amountMinor: number;
  gst: GstSplit;
  /** Promo audit with its money in ₹; `netPayableMinor` is `amountMinor`. */
  promo: PromoAudit;
  /** Invoice link data: the number, whether a tax invoice exists, and the row id the invoice print takes. */
  invoiceNumber: string | null;
  hasInvoice: boolean;
  flagOnly: boolean;
  paidAt: string | null;
  createdAt: string | null;
};

const ROUTE_OF_PAID_BY: Record<PaidBy, CandidateRoute> = { self: "full", promo: "promo", waived: "promo", college: "college" };

export function feeRowOf(r: AdminInvoiceRow): FeeRow {
  const inr = (m: number) => candidateInrMinor(m, r.currency);
  const audit = promoAuditOfRow(r);
  return {
    id: r.id,
    internId: r.partyId,
    internName: r.partyName,
    email: r.partyEmail,
    orderId: r.orderId,
    paymentId: r.paymentId ?? null,
    gateway: r.gateway ?? null,
    route: r.paidBy ? ROUTE_OF_PAID_BY[r.paidBy] : null,
    paidBy: r.paidBy ?? null,
    collegeName: r.collegeName ?? null,
    collegeRoute: r.collegeRoute ?? null,
    status: isPaidRow(r) ? "completed" : "pending",
    rawStatus: r.status,
    amountMinor: inr(r.amountMinor),
    gst: gstOfRow(r),
    promo: { ...audit, discountMinor: inr(audit.discountMinor), netPayableMinor: inr(audit.netPayableMinor) },
    invoiceNumber: displayInvoiceNumber(r, "FT-INT"),
    hasInvoice: hasInvoiceDoc(r),
    flagOnly: r.flagOnly === true,
    paidAt: r.paidAt ?? null,
    createdAt: r.createdAt,
  };
}

export const feesView = (rows: readonly FeeRow[], f: CandidateFilters, page: PageSlice) =>
  view(rows, f, page, {
    facets: { route: (r) => r.route, status: (r) => r.status },
    text: (r) => [r.internName, r.email, r.orderId, r.paymentId ?? "", r.promo.codeLabel ?? "", r.collegeName ?? "", r.invoiceNumber ?? ""].join(" "),
    minor: (r) => r.amountMinor,
  });

/* ── Stipend payouts ─────────────────────────────────────────────────── */

export type PayoutRow = {
  id: string;
  internId: string;
  internName: string;
  email: string | null;
  companyName: string | null;
  projectName: string | null;
  referenceId: string | null;
  method: string | null;
  /** ₹. */
  amountMinor: number;
  /** completed = paid; pending = still to pay (pending, failed). */
  status: CandidateStatus;
  rawStatus: string;
  scheduledFor: string | null;
  paidAt: string | null;
  createdAt: string | null;
};

/** The columns of `loadPayouts` rows this reads. */
export type PayoutSource = {
  id: string;
  internId: string;
  internName: string;
  internEmail: string | null;
  amountMinor: number;
  currency: string | null;
  status: string;
  method: string | null;
  referenceId: string | null;
  scheduledFor: string | null;
  paidAt: Date | null;
  createdAt: Date | null;
  companyName: string | null;
  projectName: string | null;
};

export const payoutRowOf = (p: PayoutSource & Record<string, unknown>): PayoutRow => ({
  id: p.id,
  internId: p.internId,
  internName: name(p.internName, "Candidate"),
  email: p.internEmail,
  companyName: p.companyName,
  projectName: p.projectName,
  referenceId: p.referenceId,
  method: p.method,
  amountMinor: candidateInrMinor(p.amountMinor, p.currency),
  status: p.status.toLowerCase() === "paid" ? "completed" : "pending",
  rawStatus: p.status,
  scheduledFor: p.scheduledFor,
  paidAt: iso(p.paidAt),
  createdAt: iso(p.createdAt),
});

export const payoutsView = (rows: readonly PayoutRow[], f: CandidateFilters, page: PageSlice) =>
  view(rows, f, page, {
    facets: { status: (r) => r.status },
    text: (r) => [r.internName, r.email ?? "", r.referenceId ?? "", r.companyName ?? "", r.projectName ?? ""].join(" "),
    minor: (r) => r.amountMinor,
  });

/* ── Completion bonuses ──────────────────────────────────────────────── */

export type BonusViewRow = {
  proposalId: string;
  internId: string;
  internName: string;
  email: string | null;
  companyName: string | null;
  projectName: string | null;
  completedAt: string | null;
  bandLabel: string | null;
  /** ₹: the payout's own amount, else what the live bands pay for the score the intern had before the +1 (then `estimated`). */
  amountMinor: number;
  estimated: boolean;
  /** completed = paid; pending = to pay (not created, pending, failed). */
  status: CandidateStatus;
  bonusStatus: BonusStatus;
  referenceId: string | null;
  paidAt: string | null;
};

/** `scoreNow` is the intern's Findtern score today: completing an internship adds 1, so the score before it is one less. */
export function bonusRowOf(r: BonusRow, scoreNow: number | null, bands: CompletionBonusBands): BonusViewRow {
  const bonusStatus = bonusStatusOf(r.payoutStatus);
  const hasAmount = r.amountMinor !== null;
  return {
    proposalId: r.proposalId,
    internId: r.internId,
    internName: r.internName,
    email: r.internEmail,
    companyName: r.companyName,
    projectName: r.projectName,
    completedAt: iso(r.completedAt),
    bandLabel: bonusBandLabel(r.bandId),
    amountMinor: hasAmount ? r.amountMinor! : bonusAmountMinor(scoreNow === null ? null : Math.max(0, scoreNow - 1), bands),
    estimated: !hasAmount,
    status: bonusStatus === "paid" ? "completed" : "pending",
    bonusStatus,
    referenceId: r.referenceId,
    paidAt: iso(r.paidAt),
  };
}

export const bonusesView = (rows: readonly BonusViewRow[], f: CandidateFilters, page: PageSlice) =>
  view(rows, f, page, {
    facets: { status: (r) => r.status },
    text: (r) => [r.internName, r.email ?? "", r.companyName ?? "", r.projectName ?? "", r.referenceId ?? ""].join(" "),
    minor: (r) => r.amountMinor,
  });

/* ── Guarantee refunds ───────────────────────────────────────────────── */

export type GuaranteeViewRow = {
  internId: string;
  internName: string;
  email: string;
  /** What the student paid for the activation fee, discount applied, GST included, ₹. */
  paidMinor: number;
  /** Still owed back, ₹ (what was actually paid, less anything already refunded). */
  refundableMinor: number;
  guaranteeStatus: GuaranteeRefundStatus;
  /** The sentence the list shows (the one guaranteeRefund writes). */
  text: string;
  reason: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  /** AI score live + 6 months + 7 working days, India days. */
  eligibleOn: string | null;
  canRefund: boolean;
  /** The Razorpay payment a refund goes back through (the Refund button's input); null when none. */
  target: (GuaranteeRefundTarget & { paymentRowId: string }) | null;
  /** pending = a refund is owed or will be (window running, due, overdue); completed = refunded; null = not eligible (listed only with no status filter). */
  status: CandidateStatus | null;
};

export function guaranteeRowOf(r: GuaranteeRefundRow): GuaranteeViewRow {
  const g = r.result;
  return {
    internId: r.internId,
    internName: r.name,
    email: r.email,
    paidMinor: r.paid.amountMinor,
    refundableMinor: g.amountMinor,
    guaranteeStatus: g.status,
    text: g.text,
    reason: g.reason,
    windowStart: g.windowStart,
    windowEnd: g.windowEnd,
    eligibleOn: g.eligibleOn,
    canRefund: g.canRefund,
    target: r.target,
    status: g.status === "refunded" ? "completed" : g.status === "running" || g.status === "due" || g.status === "overdue" ? "pending" : null,
  };
}

export const guaranteeView = (rows: readonly GuaranteeViewRow[], f: CandidateFilters, page: PageSlice) =>
  view(rows, f, page, {
    // Due or overdue = the dashboard's "Guarantee refunds due now" (rowsInView "due"): pending AND due.
    facets: { status: (r) => (r.guaranteeStatus === "due" || r.guaranteeStatus === "overdue" ? ["pending", "due"] : r.status) },
    statusValues: ["pending", "due", "completed"],
    text: (r) => `${r.internName} ${r.email}`,
    minor: (r) => r.refundableMinor,
  });

/* ── Student refunds ─────────────────────────────────────────────────── */

export type RefundViewRow = {
  id: string;
  internName: string;
  email: string | null;
  /** ₹ (intern fees are always charged in rupees). */
  amountMinor: number;
  reason: string | null;
  gatewayRefundId: string | null;
  /** completed = refunded; pending = still moving or failed (eligible, review, pending, initiated, failed). */
  status: CandidateStatus;
  rawStatus: string;
  paidAt: string | null;
  createdAt: string | null;
};

type RefundSource = { id: string; status: string; amountMinor: number; reason: string | null; createdAt: string | null; paidAt: string | null; studentName: string; studentEmail: string | null; gatewayRefundId: string | null };

export const refundRowOf = (r: RefundSource): RefundViewRow => ({
  id: r.id,
  internName: r.studentName,
  email: r.studentEmail,
  amountMinor: candidateInrMinor(r.amountMinor, "INR"),
  reason: r.reason,
  gatewayRefundId: r.gatewayRefundId,
  status: r.status === "refunded" ? "completed" : "pending",
  rawStatus: r.status,
  paidAt: r.paidAt,
  createdAt: r.createdAt,
});

export const refundsView = (rows: readonly RefundViewRow[], f: CandidateFilters, page: PageSlice) =>
  view(rows, f, page, {
    facets: { status: (r) => r.status },
    text: (r) => [r.internName, r.email ?? "", r.reason ?? "", r.gatewayRefundId ?? ""].join(" "),
    minor: (r) => r.amountMinor,
  });

/* ── Counts per view ─────────────────────────────────────────────────── */

export type CandidateViewKey = "fees" | "payouts" | "bonuses" | "guarantee" | "refunds";
export type CandidateSummary = { counts: Record<CandidateViewKey, number>; pills: Record<CandidateViewKey, Pills> };

const ALL = { offset: 0, perPage: 0 };
const NONE: CandidateFilters = { q: "" };

/** Each view's row count and pill counts with no filter applied (the numbers a tab or dashboard card shows). */
export function summarizeViews(rows: { fees: readonly FeeRow[]; payouts: readonly PayoutRow[]; bonuses: readonly BonusViewRow[]; guarantee: readonly GuaranteeViewRow[]; refunds: readonly RefundViewRow[] }): CandidateSummary {
  const s = {
    fees: feesView(rows.fees, NONE, ALL).summary,
    payouts: payoutsView(rows.payouts, NONE, ALL).summary,
    bonuses: bonusesView(rows.bonuses, NONE, ALL).summary,
    guarantee: guaranteeView(rows.guarantee, NONE, ALL).summary,
    refunds: refundsView(rows.refunds, NONE, ALL).summary,
  };
  const keys = Object.keys(s) as CandidateViewKey[];
  return {
    counts: Object.fromEntries(keys.map((k) => [k, s[k].all])) as CandidateSummary["counts"],
    pills: Object.fromEntries(keys.map((k) => [k, s[k].pills])) as CandidateSummary["pills"],
  };
}
