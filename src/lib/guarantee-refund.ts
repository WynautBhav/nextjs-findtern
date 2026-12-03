import { isBusinessDay } from "./business-days.ts";
import { formatDate, formatMoney } from "./format.ts";
import { GUARANTEE_MONTHS, type GuaranteeState } from "./guarantee.ts";
import { addDays, todayIst } from "./offer.ts";

/**
 * Guaranteed Internship refund, in one pure function for the admin list, its CSV and the route that starts a refund.
 *
 * Owner rule (1 Dec 2026): the GUARANTEE_MONTHS window starts the India day the AI interview score goes live; the refund
 * is due REFUND_WORKING_DAYS working days after the window closes (site copy: content/guarantee.ts "within 7 working
 * days"); the amount is exactly what the student paid for the activation fee, GST included (money actually received, so a
 * 50% promo refunds the discounted amount). College-code students have no guarantee; a student whose guarantee ended is
 * not eligible, and the reason is the one guaranteeReason gives.
 *
 * Assumptions, each one constant or one line here: working days are Monday to Friday with holidays ignored (the same rule as
 * business-days.ts; no holiday list covers every year); the window is still open on its last day, so a refund is due from
 * the day after; a student who was hired (hired / completed, or a hire date) was placed and is owed no refund (no code
 * implements the "160 hours" placement test the site copy describes, so any hire counts).
 */
export const REFUND_WORKING_DAYS = 7;

/** payment_refunds.reason of a refund started from the Guarantee refunds tab. */
export const GUARANTEE_REFUND_REASON = "guarantee_window";

export type GuaranteeRefundStatus = "not_started" | "running" | "due" | "overdue" | "not_eligible" | "refunded";

export type GuaranteeRefundStudent = {
  /** When the first live score was published (intern_onboarding.ai_score_live_at); null before it. */
  scoreLiveAt: Date | string | null;
  /** Money received for the activation fee, in ₹ (a USD payment is converted at ₹100 = $1 by the loader). */
  paid: { amountMinor: number };
  /** Refunded already, in ₹ (payment_refunds rows that settled). */
  refundedMinor: number;
  /** A refund has been sent to the gateway and not settled yet. */
  refundStarted: boolean;
  guarantee: GuaranteeState;
  guaranteeWhy: string | null;
  hired: boolean;
};

export type GuaranteeRefund = {
  status: GuaranteeRefundStatus;
  /** Why not eligible, in staff words; null otherwise. */
  reason: string | null;
  /** Still to refund, ₹ minor units; 0 when nothing is owed. */
  amountMinor: number;
  /** India days, YYYY-MM-DD; null while the score is not live. */
  windowStart: string | null;
  windowEnd: string | null;
  eligibleOn: string | null;
  /** The sentence the list and CSV show. */
  text: string;
  /** The window has closed, an amount is owed and no refund is under way: the Refund button may show. */
  canRefund: boolean;
};

/** The same day-of-month `months` later, or the month's last day when it has none (31 Aug + 6 = 28 Feb). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, last))).toISOString().slice(0, 10);
}

function addWorkingDays(day: string, count: number): string {
  let left = count;
  let d = day;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) left -= 1;
  }
  return d;
}

const dayText = (day: string) => formatDate(`${day}T06:00:00Z`);

export function guaranteeRefund(s: GuaranteeRefundStudent, now: Date = new Date()): GuaranteeRefund {
  const live = s.scoreLiveAt ? new Date(s.scoreLiveAt) : null;
  const windowStart = live && !Number.isNaN(live.getTime()) ? todayIst(live) : null;
  const windowEnd = windowStart ? addMonths(windowStart, GUARANTEE_MONTHS) : null;
  const eligibleOn = windowEnd ? addWorkingDays(windowEnd, REFUND_WORKING_DAYS) : null;
  const left = Math.max(0, s.paid.amountMinor - s.refundedMinor);
  const money = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
  const out = (status: GuaranteeRefundStatus, text: string, extra: Partial<GuaranteeRefund> = {}): GuaranteeRefund => ({
    status, reason: null, amountMinor: 0, windowStart, windowEnd, eligibleOn, text, canRefund: false, ...extra,
  });
  const notEligible = (reason: string) => out("not_eligible", `Not eligible: ${reason}`, { reason });

  // Any settled refund closes the guarantee (owner, 3 Dec 2026: Log payment may record a partial refund; one refund per payment).
  if (s.paid.amountMinor > 0 && (left === 0 || s.refundedMinor > 0)) return out("refunded", `Refunded ${money(s.refundedMinor)}`);
  if (s.paid.amountMinor <= 0) return notEligible("No fee paid");
  if (s.guarantee === "none") return notEligible(s.guaranteeWhy ?? "Joined with a college code");
  if (s.guarantee === "ended") return notEligible(s.guaranteeWhy ?? "Guarantee ended");
  if (s.hired) return notEligible("Placed with an employer");
  if (!windowEnd || !eligibleOn) return out("not_started", "Starts when the AI interview score goes live", { amountMinor: left });

  const today = todayIst(now);
  if (today <= windowEnd) return out("running", `May expect ${money(left)} refund after ${dayText(eligibleOn)}`, { amountMinor: left });
  const overdue = today > eligibleOn;
  return out(overdue ? "overdue" : "due", `${money(left)} refund ${overdue ? "was due" : "due by"} ${dayText(eligibleOn)}`, {
    amountMinor: left,
    canRefund: !s.refundStarted,
  });
}

export const GUARANTEE_REFUND_LABEL: Record<GuaranteeRefundStatus, string> = {
  not_started: "Not started",
  running: "Window running",
  due: "Due",
  overdue: "Overdue",
  not_eligible: "Not eligible",
  refunded: "Refunded",
};

/** The quick views of the admin tab. Upcoming: window running, refund date within UPCOMING_DAYS. Due now: due or overdue. */
export const UPCOMING_DAYS = 30;
export const GUARANTEE_VIEWS = ["upcoming", "due", "not_eligible", "refunded"] as const;
export type GuaranteeView = (typeof GUARANTEE_VIEWS)[number];
export const GUARANTEE_VIEW_LABEL: Record<GuaranteeView, string> = {
  upcoming: "Upcoming (next 30 days)",
  due: "Due now",
  not_eligible: "Not eligible",
  refunded: "Refunded",
};

/** One rule for the list, its tiles and the CSV: an unknown or empty view keeps every row. */
export function inGuaranteeView(r: GuaranteeRefund, view: string, now: Date = new Date()): boolean {
  switch (view) {
    case "upcoming":
      return r.status === "running" && r.eligibleOn !== null && r.eligibleOn <= addDays(todayIst(now), UPCOMING_DAYS);
    case "due":
      return r.status === "due" || r.status === "overdue";
    case "not_eligible":
      return r.status === "not_eligible";
    case "refunded":
      return r.status === "refunded";
    default:
      return true;
  }
}

/** The Razorpay payment a refund goes back through. `paymentAmountMinor` is in ₹ like the amount owed; `currency` is the payment's own, for the gateway call. */
export type GuaranteeRefundTarget = { gateway: string | null; paymentId: string | null; paymentAmountMinor: number; currency?: string | null };

export type GuaranteeRefundDecision = { ok: true; amountMinor: number } | { ok: false; reason: "bad_amount" | "not_due" | "no_gateway_payment"; httpStatus: 409 | 422 };

/**
 * Whether the server may start a refund now, recomputed from the same guaranteeRefund the list shows (never from what the
 * browser says is due). The amount the admin confirmed must equal what is owed exactly, so a negative, zero, over-cap or
 * stale amount is refused; money goes back through Razorpay only for a Razorpay payment of exactly that amount.
 */
export function guaranteeRefundDecision(r: GuaranteeRefund, target: GuaranteeRefundTarget | null, requestedMinor: unknown): GuaranteeRefundDecision {
  if (!r.canRefund) return { ok: false, reason: "not_due", httpStatus: 409 };
  if (typeof requestedMinor !== "number" || !Number.isInteger(requestedMinor) || requestedMinor <= 0 || requestedMinor !== r.amountMinor) {
    return { ok: false, reason: "bad_amount", httpStatus: 422 };
  }
  if (!target || target.gateway !== "razorpay" || !target.paymentId || target.paymentAmountMinor !== requestedMinor) {
    return { ok: false, reason: "no_gateway_payment", httpStatus: 422 };
  }
  return { ok: true, amountMinor: requestedMinor };
}
