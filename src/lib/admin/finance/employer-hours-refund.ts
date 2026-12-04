import { FEE_BAND_LABEL, feeBandOfScore } from "../../per-hire-fee.ts";
import { isActiveHire } from "../../hire-status.ts";
import { placementLedger } from "../../dues.ts";
import { monthChargeMinor, monthIsPaid, orderForMonth } from "../../employer-credit.ts";
import { postpaidAnchor } from "../../billing-plan.ts";
import { dayDetails, DEFAULT_DAY_HOURS, engagementPeriods, uncoveredParts, type Period } from "../../employer-timesheets.ts";
import { manualRefundId, orderRefunds, settledOrders } from "../../refund-accounting.ts";
import type { Offer } from "../../offer.ts";
import { stipendHoursOf } from "./intern-stipend.ts";

/**
 * Billing › Employers › Refunds (owner sketch, 4 Dec 2026): what a company gets back for the hours its intern did not work
 * in the current month. Pure: no DB, no React; the list, the "Add a manual refund" form and the server all use it.
 *
 *   Expected hours = the hours a month the offer booked (the timesheet month's target)
 *   Hours worked   = Present hours on the month's approved timesheets
 *   Paid leave     = Absent / Leave hours, up to the offer's paid leaves a month (8 h a day), as on Intern › Stipend
 *   Balance        = Expected − (Hours worked + Paid leave)
 *   Balance ≤ 0    → "No refund required"
 *   Balance > 0    → Refund = Balance × price per hour, where the price is what that month was charged ÷ expected hours
 *                    (so a discounted month refunds at its discounted rate) and the refund never exceeds that charge.
 */

export type HoursHire = {
  proposalId: string;
  status: string;
  employerId: string;
  company: string;
  fpoc: string | null;
  email: string | null;
  phone: string | null;
  candidate: string;
  offer: Offer;
  /** proposals.offer_details as stored: the ledger reads it the way checkout priced it. */
  offerDetails: unknown;
  currency: string | null;
  hiredAt: string | null;
};
export type HoursSheet = { proposalId: string; status: string; periodStart: string; periodEnd: string; entries: unknown };
export type HoursOrder = { id: string; employerId: string; status: string; amountMinor: number; currency: string; raw: unknown; paidAt: string | null };
export type HoursCredit = { proposalId: string; monthIndex: number; status: string };

/**
 * refund      : a positive balance on a paid month with an approved timesheet: Log refund.
 * none        : the balance is zero or negative: No refund required.
 * waiting     : the month's timesheet is not approved yet, so the hours are not final.
 * not_paid    : the company has not paid this month, so there is nothing to give back.
 * refunded    : this month was already refunded (here, or as a timesheet credit).
 * not_started : the engagement has not started (or has no start date).
 */
export type HoursState = "refund" | "none" | "waiting" | "not_paid" | "refunded" | "not_started";

export type HoursRefundRow = {
  proposalId: string;
  employerId: string;
  company: string;
  fpoc: string | null;
  email: string | null;
  phone: string | null;
  candidate: string;
  role: string;
  /** Espresso / Cappuccino / Latte, from the score the offer was priced on; null when it stored none. */
  band: string | null;
  currency: "INR" | "USD";
  /** The engagement month (1-based) the row is about, and its days; null before the start. */
  month: number | null;
  months: number;
  period: Period | null;
  /** "Approved", "Submitted", "Draft", "Rejected" or "Not submitted": the month's own sheet(s). */
  timesheet: string;
  /** What the company paid for this month; null when it has not. */
  paidMinor: number | null;
  /** The order that paid it: the refund is recorded against it. */
  orderRowId: string | null;
  expectedHours: number;
  workedHours: number;
  /** Absent / Leave hours this month that the paid leave covers. */
  paidLeaveHours: number;
  /** Paid leave days still unused this month, of `paidLeaveDays`. */
  paidLeaveLeftDays: number;
  paidLeaveDays: number;
  /** Expected − (worked + paid leave); negative means more was worked than booked. */
  balanceHours: number;
  /** Price per hour this month (minor units, rounded); 0 when unpaid. */
  rateMinor: number;
  refundMinor: number;
  state: HoursState;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The refund key: one hours refund per hire-month, so a double click or a second admin records it once. */
export const hoursRefundKey = (proposalId: string, month: number) => `hours_${proposalId}_${month}`;

/** Which engagement month `today` (YYYY-MM-DD, India) falls in; after the last month, the last one. Null before the start. */
export function currentMonthOf(anchor: string | null, months: number, today: string): { k: number; period: Period } | null {
  if (!anchor || months < 1) return null;
  const periods = engagementPeriods(anchor, months);
  if (periods.length === 0 || today < periods[0].start) return null;
  const i = periods.findIndex((p) => today >= p.start && today <= p.end);
  const k = i >= 0 ? i + 1 : periods.length;
  return { k, period: periods[k - 1] };
}

/** The money rule on its own, for the form: balance and refund from the hours and what the month was charged. */
export function hoursRefund(input: { expectedHours: number; workedHours: number; paidLeaveHours: number; paidMinor: number | null }): { balanceHours: number; rateMinor: number; refundMinor: number } {
  const expected = Math.max(0, input.expectedHours);
  const balanceHours = r2(expected - (Math.max(0, input.workedHours) + Math.max(0, input.paidLeaveHours)));
  const paid = input.paidMinor ?? 0;
  if (!(expected > 0) || !(paid > 0)) return { balanceHours, rateMinor: 0, refundMinor: 0 };
  const rateMinor = Math.round(paid / expected);
  const short = Math.min(expected, balanceHours);
  const refundMinor = short > 0 ? Math.min(paid, Math.round((paid * short) / expected)) : 0;
  return { balanceHours, rateMinor, refundMinor };
}

const SHEET_LABEL: Record<string, string> = { approved: "Approved", submitted: "Submitted", draft: "Draft", rejected: "Rejected" };

/** Hours of a month from its sheets: worked from approved ones only; a day listed by two sheets counts once. Final when approved sheets cover every day. */
export function monthHours(sheets: readonly HoursSheet[], period: Period): { workedHours: number; leaveHours: number; label: string; final: boolean } {
  const mine = sheets.filter((s) => s.periodStart.slice(0, 10) <= period.end && s.periodEnd.slice(0, 10) >= period.start);
  if (mine.length === 0) return { workedHours: 0, leaveHours: 0, label: "Not submitted", final: false };
  const approvedSheets = mine.filter((s) => s.status === "approved");
  const seen = new Set<string>();
  let workedHours = 0;
  let leaveHours = 0;
  for (const s of approvedSheets) {
    for (const d of dayDetails(s.entries, new Date(s.periodStart), new Date(s.periodEnd))) {
      if (d.date < period.start || d.date > period.end || seen.has(d.date)) continue;
      seen.add(d.date);
      workedHours += d.hours;
      if (d.status === "Absent" || d.status === "Leave") leaveHours += DEFAULT_DAY_HOURS;
    }
  }
  // The weakest sheet names the month: one still in draft means the month is not final.
  const order = ["rejected", "draft", "submitted", "approved"];
  const worst = mine.map((s) => s.status).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  // Final only when approved sheets cover every day of the month: days still to come are not "not worked".
  const covered = uncoveredParts(period, approvedSheets.map((x) => ({ start: x.periodStart.slice(0, 10), end: x.periodEnd.slice(0, 10) }))).length === 0;
  const label = worst === "approved" && !covered ? "Part approved" : (SHEET_LABEL[worst] ?? worst);
  return { workedHours: r2(workedHours), leaveHours, label, final: covered && approvedSheets.length === mine.length };
}

/** Did this page already refund month `k` of the hire on `order` (the order that paid that month)? The timesheet-credit paths ask too, so a month is never given back twice. */
export function hoursRefundedOn(order: { status: string; amountMinor: number; currency: string; raw: unknown } | null, proposalId: string, k: number): boolean {
  if (!order) return false;
  const id = manualRefundId(hoursRefundKey(proposalId, k));
  return orderRefunds(order).refunds.some((e) => e.id === id);
}

/** Was this month already given back: an hours refund on its order, or a timesheet credit refunded or rolled over? */
function alreadyBack(proposalId: string, k: number, order: HoursOrder | null, credits: readonly HoursCredit[]): boolean {
  if (credits.some((c) => c.proposalId === proposalId && c.monthIndex === k && (c.status === "refunded" || c.status === "rolled_over"))) return true;
  return hoursRefundedOn(order, proposalId, k);
}

/** One row per running internship of a real company (full-time hires have no hours to refund). */
export function hoursRefundRows(hires: readonly HoursHire[], sheets: readonly HoursSheet[], orders: readonly HoursOrder[], credits: readonly HoursCredit[], today: string): HoursRefundRow[] {
  const sheetsOf = new Map<string, HoursSheet[]>();
  for (const s of sheets) sheetsOf.set(s.proposalId, [...(sheetsOf.get(s.proposalId) ?? []), s]);
  const ordersOf = new Map<string, HoursOrder[]>();
  for (const o of orders) ordersOf.set(o.employerId, [...(ordersOf.get(o.employerId) ?? []), o]);

  const rows: HoursRefundRow[] = [];
  for (const h of hires) {
    if (!isActiveHire(h) || h.offer.fullTime) continue;
    const offer = h.offer;
    const currency = (offer.currency === "USD" ? "USD" : "INR") as "INR" | "USD";
    const company = settledOrders(ordersOf.get(h.employerId) ?? []);
    const cur = currentMonthOf(postpaidAnchor(offer.startDate, h.hiredAt), offer.months, today);
    const expectedHours = stipendHoursOf(offer);
    const paidLeaveDays = Math.max(0, offer.paidLeavesPerMonth || 0);
    const base = {
      proposalId: h.proposalId,
      employerId: h.employerId,
      company: h.company,
      fpoc: h.fpoc,
      email: h.email,
      phone: h.phone,
      candidate: h.candidate,
      role: offer.roleTitle || "Internship",
      band: ((b) => (b ? FEE_BAND_LABEL[b].plan : null))(feeBandOfScore(offer.candidateScore)),
      currency,
      months: offer.months,
      expectedHours,
      paidLeaveDays,
    };
    if (!cur) {
      rows.push({ ...base, month: null, period: null, timesheet: "Not started", paidMinor: null, orderRowId: null, workedHours: 0, paidLeaveHours: 0, paidLeaveLeftDays: paidLeaveDays, balanceHours: 0, rateMinor: 0, refundMinor: 0, state: "not_started" });
      continue;
    }
    const ledger = placementLedger({ id: h.proposalId, status: h.status, offerDetails: h.offerDetails, hiredAt: h.hiredAt, currency: h.currency }, company);
    const periods = engagementPeriods(postpaidAnchor(offer.startDate, h.hiredAt)!, offer.months);
    const monthRow = (k: number): HoursRefundRow => {
      const period = periods[k - 1];
      const paid = monthIsPaid(ledger, k) ? monthChargeMinor(ledger) : null;
      const order = paid == null ? null : orderForMonth(h.proposalId, k, company);
      const hrs = monthHours(sheetsOf.get(h.proposalId) ?? [], period);
      const paidLeaveHours = Math.min(hrs.leaveHours, paidLeaveDays * DEFAULT_DAY_HOURS);
      const usedDays = Math.ceil(paidLeaveHours / DEFAULT_DAY_HOURS);
      const money = hoursRefund({ expectedHours, workedHours: hrs.workedHours, paidLeaveHours, paidMinor: paid });
      // Worked already past the booked hours: no refund, even before the month is final (the balance can only fall).
      const state: HoursState =
        paid == null || !order ? "not_paid"
        : alreadyBack(h.proposalId, k, order, credits) ? "refunded"
        : money.balanceHours <= 0 ? "none"
        : !hrs.final ? "waiting"
        : money.refundMinor > 0 ? "refund"
        : "none";
      return {
        ...base,
        month: k,
        period,
        timesheet: hrs.label,
        paidMinor: paid,
        orderRowId: order?.id ?? null,
        workedHours: hrs.workedHours,
        paidLeaveHours,
        paidLeaveLeftDays: Math.max(0, paidLeaveDays - usedDays),
        balanceHours: money.balanceHours,
        rateMinor: money.rateMinor,
        refundMinor: state === "refund" ? money.refundMinor : 0,
        state,
      };
    };
    // The month just finished stays on the row while its refund is still open (to refund, or its timesheet pending).
    const prev = cur.k > 1 ? monthRow(cur.k - 1) : null;
    rows.push(prev && (prev.state === "refund" || prev.state === "waiting") ? prev : monthRow(cur.k));
  }
  // Money owed back first, biggest first; then the rest by company.
  const rank: Record<HoursState, number> = { refund: 0, waiting: 1, none: 2, not_paid: 3, refunded: 4, not_started: 5 };
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || b.refundMinor - a.refundMinor || a.company.localeCompare(b.company) || a.candidate.localeCompare(b.candidate));
}
