import { FEE_BAND_LABEL, feeBandOfScore, type FeeBand } from "../../per-hire-fee.ts";
import { isActiveHire } from "../../hire-status.ts";
import { placementLedger, promoCodeOf, promoDiscountOf } from "../../dues.ts";
import { orderNotes } from "../../billing-plan.ts";
import { monthChargeMinor, monthIsPaid, orderForMonth } from "../../employer-credit.ts";
import { postpaidAnchor } from "../../billing-plan.ts";
import { dayDetails, DEFAULT_DAY_HOURS, engagementPeriods, uncoveredParts, type Period } from "../../employer-timesheets.ts";
import { manualRefundId, orderRefunds, settledOrders } from "../../refund-accounting.ts";
import type { Offer, WeeklySchedule } from "../../offer.ts";
import { stipendHoursOf } from "./intern-stipend.ts";

/**
 * Billing › Employers › Refunds (owner brief v2, 4 Dec 2026): what a company gets back for the hours its intern did not
 * work. Pure: no DB, no React; the list, the "Add a manual refund" form and the server all use it. Two models, picked by
 * how the hire was paid (the ledger's plan):
 *
 * Monthly (paid month by month), for the current month:
 *   Expected hours = the hours a month the offer booked (working days less the paid-leave allowance, 8 h a day)
 *   Fixed offs     = "Fixed off" / "Holiday" days on the offer's working days, on the month's approved sheets (8 h each)
 *   Hours worked   = Present hours on the month's approved timesheets
 *   Paid leave     = the paid leave still UNUSED this month (allowance − Absent/Leave days, 8 h a day; owner, 4 Dec)
 *   Balance        = (Expected − Fixed offs) − (Hours worked + Paid leave)
 *
 * Upfront (the whole contract paid at once), for the whole engagement; no paid leave, no fixed offs (owner brief):
 *   Balance        = Expected a month × months − every approved hour worked so far
 *
 * Both: Balance ≤ 0 → "No refund required"; else Refund = Balance × price per hour, the price being what was charged ÷
 * the booked hours (owner, 4 Dec: keep this, not the band rate), so a discounted month refunds at its discounted rate,
 * and the refund never exceeds what was paid less what was already given back.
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
  /** The candidate (users.id), for the profile window. */
  internId?: string | null;
};
export type HoursSheet = { proposalId: string; status: string; periodStart: string; periodEnd: string; entries: unknown };
export type HoursOrder = { id: string; employerId: string; status: string; amountMinor: number; currency: string; raw: unknown; paidAt: string | null };
export type HoursCredit = { proposalId: string; monthIndex: number; status: string; amountMinor?: number };

/**
 * refund      : a positive balance on a paid month (upfront: on the paid contract) with approved timesheets: Log refund.
 * none        : the balance is zero or negative: No refund required.
 * waiting     : the month's timesheet is not approved yet, so the hours are not final.
 * not_paid    : the company has not paid this month, so there is nothing to give back.
 * refunded    : this month was already refunded (here, or as a timesheet credit).
 * not_started : the engagement has not started (or has no start date).
 * if_ended    : paid upfront and running: what would go back if the contract ended now (Log refund still allowed);
 *               not counted as owed, since nothing is due unless it ends.
 */
export type HoursState = "refund" | "if_ended" | "none" | "waiting" | "not_paid" | "refunded" | "not_started";

export type HoursPlan = "monthly" | "upfront";

export type HoursRefundRow = {
  /** monthly: the current month on its own; upfront: the whole contract paid at once. */
  plan: HoursPlan;
  proposalId: string;
  internId: string | null;
  employerId: string;
  company: string;
  fpoc: string | null;
  email: string | null;
  phone: string | null;
  candidate: string;
  role: string;
  /** Espresso / Cappuccino / Latte, from the score the offer was priced on; null when it stored none. */
  band: string | null;
  /** The band itself and the score, for the band tag. */
  bandKey: FeeBand | null;
  score: number | null;
  currency: "INR" | "USD";
  /** The engagement month (1-based) the row is about, and its days; null before the start. */
  month: number | null;
  months: number;
  period: Period | null;
  /** "Approved", "Submitted", "Draft", "Rejected" or "Not submitted": the month's own sheet(s). */
  timesheet: string;
  /** What the company paid for this month (upfront: the stipend of the whole contract); null when it has not. */
  paidMinor: number | null;
  /** The price before a promo code (the month's charge, or the contract's stipend); equals `paidMinor` without a code. */
  listMinor: number | null;
  /** The promo code on the payment, and what it took off (0 without one). */
  promoCode: string | null;
  promoMinor: number;
  /** The most that can still be refunded: paid less what was already given back for this hire. */
  refundCapMinor: number;
  /** The order that paid it: the refund is recorded against it. */
  orderRowId: string | null;
  /** Booked hours: a month (monthly) or the whole contract (upfront). */
  expectedHours: number;
  /** Fixed offs and holidays on working days this month (monthly only; 0 upfront). */
  fixedOffHours: number;
  /** Fixed offs the timesheet marks on the week's days off (weekends): already outside the booked hours, so not taken off. */
  weeklyOffDays: number;
  workedHours: number;
  /** The unused paid leave counted as hours (monthly only; 0 upfront). */
  paidLeaveHours: number;
  /** Paid leave days still unused this month, of `paidLeaveDays`. */
  paidLeaveLeftDays: number;
  paidLeaveDays: number;
  /** (Expected − fixed offs) − (worked + paid leave); negative means more was worked than booked. */
  balanceHours: number;
  /** Price per hour this month (minor units, rounded); 0 when unpaid. */
  rateMinor: number;
  refundMinor: number;
  state: HoursState;
  /**
   * The payment cycle, drawn as on the Stipend tab, from the same ledger as the refund (`placementLedger`), so the row
   * agrees with itself: stipend book value, received, still to come.
   */
  cycle: { months: number; paidMonths: number; paidInFull: boolean; totalMinor: number; receivedMinor: number; remainingMinor: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The refund key: one hours refund per hire-month, so a double click or a second admin records it once. */
export const hoursRefundKey = (proposalId: string, month: number) => `hours_${proposalId}_${month}`;
/**
 * What a month really cost the company: its charge less the promo code on the order that paid it. A code never takes the
 * hiring fee (checkout's rule), so it all comes off the stipend. Only a one-hire order can be pinned to its hire, as in the
 * ledger; a code on a multi-hire order is left out.
 */
export function paidForMonth(chargeMinor: number, order: { raw: unknown } | null): { paidMinor: number; promoMinor: number; promoCode: string | null } {
  if (!order || orderNotes(order.raw).ids.length > 1) return { paidMinor: chargeMinor, promoMinor: 0, promoCode: null };
  const promoMinor = Math.min(chargeMinor, promoDiscountOf(order.raw));
  return { paidMinor: chargeMinor - promoMinor, promoMinor, promoCode: promoMinor > 0 ? promoCodeOf(order.raw) : null };
}

/** Marks the upfront contract (not a month) in `hoursRefundedOn`. */
export const UPFRONT = "upfront" as const;
/** The one refund of an upfront contract's unworked hours. */
export const hoursUpfrontKey = (proposalId: string) => `hours_${proposalId}_upfront`;

/** Which engagement month `today` (YYYY-MM-DD, India) falls in; after the last month, the last one. Null before the start. */
export function currentMonthOf(anchor: string | null, months: number, today: string): { k: number; period: Period } | null {
  if (!anchor || months < 1) return null;
  const periods = engagementPeriods(anchor, months);
  if (periods.length === 0 || today < periods[0].start) return null;
  const i = periods.findIndex((p) => today >= p.start && today <= p.end);
  const k = i >= 0 ? i + 1 : periods.length;
  return { k, period: periods[k - 1] };
}

/**
 * The money rule on its own, for the form: balance and refund from the hours and what was charged. The price per hour is
 * the charge ÷ the booked hours (fixed offs do not change it; they only lower the hours owed).
 */
export function hoursRefund(input: { expectedHours: number; workedHours: number; paidLeaveHours: number; paidMinor: number | null; fixedOffHours?: number }): { balanceHours: number; rateMinor: number; refundMinor: number } {
  const expected = Math.max(0, input.expectedHours);
  const owed = Math.max(0, expected - Math.max(0, input.fixedOffHours ?? 0));
  const balanceHours = r2(owed - (Math.max(0, input.workedHours) + Math.max(0, input.paidLeaveHours)));
  const paid = input.paidMinor ?? 0;
  if (!(expected > 0) || !(paid > 0)) return { balanceHours, rateMinor: 0, refundMinor: 0 };
  const rateMinor = Math.round(paid / expected);
  const short = Math.min(expected, balanceHours);
  const refundMinor = short > 0 ? Math.min(paid, Math.round((paid * short) / expected)) : 0;
  return { balanceHours, rateMinor, refundMinor };
}

/** The offer's working week as JS weekdays (0 = Sunday). */
export const WORK_DAYS: Record<WeeklySchedule, readonly number[]> = { mon_fri: [1, 2, 3, 4, 5], mon_sat: [1, 2, 3, 4, 5, 6], sun_thu: [0, 1, 2, 3, 4] };

const SHEET_LABEL: Record<string, string> = { approved: "Approved", submitted: "Submitted", draft: "Draft", rejected: "Rejected" };

/** Hours of a month from its sheets: worked from approved ones only; a day listed by two sheets counts once. Final when approved sheets cover every day. */
export function monthHours(sheets: readonly HoursSheet[], period: Period, workDays: readonly number[] = WORK_DAYS.mon_fri): { workedHours: number; leaveHours: number; fixedOffHours: number; weeklyOffDays: number; label: string; final: boolean } {
  const mine = sheets.filter((s) => s.periodStart.slice(0, 10) <= period.end && s.periodEnd.slice(0, 10) >= period.start);
  if (mine.length === 0) return { workedHours: 0, leaveHours: 0, fixedOffHours: 0, weeklyOffDays: 0, label: "Not submitted", final: false };
  const approvedSheets = mine.filter((s) => s.status === "approved");
  const seen = new Set<string>();
  let workedHours = 0;
  let leaveHours = 0;
  let fixedOffHours = 0;
  let weeklyOffDays = 0;
  for (const s of approvedSheets) {
    for (const d of dayDetails(s.entries, new Date(s.periodStart), new Date(s.periodEnd))) {
      if (d.date < period.start || d.date > period.end || seen.has(d.date)) continue;
      seen.add(d.date);
      workedHours += d.hours;
      if (d.status === "Absent" || d.status === "Leave") leaveHours += DEFAULT_DAY_HOURS;
      // A fixed off or holiday on a day the offer works lowers the month's hours; one on a weekend off was never booked.
      if (d.status === "Fixed off" || d.status === "Holiday") {
        if (workDays.includes(new Date(`${d.date}T00:00:00Z`).getUTCDay())) fixedOffHours += DEFAULT_DAY_HOURS;
        else weeklyOffDays += 1;
      }
    }
  }
  // The weakest sheet names the month: one still in draft means the month is not final.
  const order = ["rejected", "draft", "submitted", "approved"];
  const worst = mine.map((s) => s.status).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  // Final only when approved sheets cover every day of the month: days still to come are not "not worked".
  const covered = uncoveredParts(period, approvedSheets.map((x) => ({ start: x.periodStart.slice(0, 10), end: x.periodEnd.slice(0, 10) }))).length === 0;
  const label = worst === "approved" && !covered ? "Part approved" : (SHEET_LABEL[worst] ?? worst);
  return { workedHours: r2(workedHours), leaveHours, fixedOffHours, weeklyOffDays, label, final: covered && approvedSheets.length === mine.length };
}

/** Did this page already refund month `k` of the hire on `order` (the order that paid that month)? The timesheet-credit paths ask too, so a month is never given back twice. */
export function hoursRefundedOn(order: { status: string; amountMinor: number; currency: string; raw: unknown } | null, proposalId: string, k: number | typeof UPFRONT): boolean {
  if (!order) return false;
  const id = manualRefundId(k === UPFRONT ? hoursUpfrontKey(proposalId) : hoursRefundKey(proposalId, k));
  return orderRefunds(order).refunds.some((e) => e.id === id);
}

/** What was already given back for a hire on its order (every hours refund) plus its credits refunded or rolled over. */
export function givenBackMinor(order: { status: string; amountMinor: number; currency: string; raw: unknown } | null, proposalId: string, credits: readonly HoursCredit[]): number {
  const prefix = manualRefundId(`hours_${proposalId}_`);
  const onOrder = order ? orderRefunds(order).refunds.filter((e) => e.id.startsWith(prefix)).reduce((a, e) => a + e.amountMinor, 0) : 0;
  const asCredit = credits.filter((c) => c.proposalId === proposalId && (c.status === "refunded" || c.status === "rolled_over")).reduce((a, c) => a + Math.max(0, c.amountMinor ?? 0), 0);
  return onOrder + asCredit;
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
    const workDays = WORK_DAYS[offer.weeklySchedule] ?? WORK_DAYS.mon_fri;
    const mySheets = sheetsOf.get(h.proposalId) ?? [];
    const lg = placementLedger({ id: h.proposalId, status: h.status, offerDetails: h.offerDetails, hiredAt: h.hiredAt, currency: h.currency }, company);
    const cycle = ((): HoursRefundRow["cycle"] => {
      const months = Math.max(0, offer.months);
      if (lg.plan === "upfront") {
        const total = Math.max(0, lg.totalMinor - lg.feeMinor);
        return { months, paidMonths: months, paidInFull: true, totalMinor: total, receivedMinor: total, remainingMinor: 0 };
      }
      const each = monthChargeMinor(lg) ?? 0;
      const paidMonths = Math.min(months, lg.monthsPaid);
      // Received is what was really paid: promo codes on this hire's orders come off it, so the book value does too.
      const received = Math.max(0, each * paidMonths - Math.max(0, lg.promoMinor));
      const remaining = each * (months - paidMonths);
      return { months, paidMonths, paidInFull: false, totalMinor: received + remaining, receivedMinor: received, remainingMinor: remaining };
    })();
    const base = {
      cycle,
      proposalId: h.proposalId,
      internId: h.internId ?? null,
      employerId: h.employerId,
      company: h.company,
      fpoc: h.fpoc,
      email: h.email,
      phone: h.phone,
      candidate: h.candidate,
      role: offer.roleTitle || "Internship",
      band: ((b) => (b ? FEE_BAND_LABEL[b].plan : null))(feeBandOfScore(offer.candidateScore)),
      bandKey: feeBandOfScore(offer.candidateScore),
      score: offer.candidateScore ?? null,
      currency,
      months: offer.months,
      paidLeaveDays,
    };
    if (!cur) {
      rows.push({ ...base, plan: lg.plan === "upfront" ? "upfront" : "monthly", month: null, period: null, timesheet: "Not started", paidMinor: null, listMinor: null, promoCode: null, promoMinor: 0, refundCapMinor: 0, orderRowId: null, expectedHours, fixedOffHours: 0, weeklyOffDays: 0, workedHours: 0, paidLeaveHours: 0, paidLeaveLeftDays: paidLeaveDays, balanceHours: 0, rateMinor: 0, refundMinor: 0, state: "not_started" });
      continue;
    }
    const ledger = lg;
    const periods = engagementPeriods(postpaidAnchor(offer.startDate, h.hiredAt)!, offer.months);

    if (ledger.plan === "upfront") {
      // The whole contract at once: every booked hour against every approved hour so far; no paid leave, no fixed offs.
      const whole: Period = { start: periods[0].start, end: periods[periods.length - 1].end };
      const totalHours = expectedHours * offer.months;
      const paid = monthIsPaid(ledger, 1) ? Math.max(0, ledger.totalMinor - ledger.feeMinor) || null : null;
      const order = paid == null ? null : orderForMonth(h.proposalId, 1, company);
      const hrs = monthHours(mySheets, whole, workDays);
      const back = givenBackMinor(order, h.proposalId, credits);
      const cap = paid == null ? 0 : Math.max(0, paid - back);
      const money = hoursRefund({ expectedHours: totalHours, workedHours: hrs.workedHours, paidLeaveHours: 0, paidMinor: paid });
      // Hours are final enough once no sheet waits on approval; days still to come are what an early end refunds.
      const pendingSheet = mySheets.some((x) => x.status !== "approved");
      const state: HoursState =
        paid == null || !order ? "not_paid"
        : hoursRefundedOn(order, h.proposalId, UPFRONT) || cap <= 0 ? "refunded"
        : money.balanceHours <= 0 ? "none"
        : pendingSheet ? "waiting"
        : "if_ended";
      rows.push({
        ...base,
        plan: "upfront",
        month: cur.k,
        period: whole,
        timesheet: pendingSheet ? hrs.label : mySheets.length ? "Approved so far" : "Not submitted",
        paidMinor: paid,
        listMinor: paid == null ? null : paid + Math.max(0, ledger.promoMinor),
        promoCode: ledger.promoMinor > 0 ? ledger.promoCode : null,
        promoMinor: Math.max(0, ledger.promoMinor),
        refundCapMinor: cap,
        orderRowId: order?.id ?? null,
        expectedHours: totalHours,
        fixedOffHours: 0,
        weeklyOffDays: 0,
        workedHours: hrs.workedHours,
        paidLeaveHours: 0,
        paidLeaveLeftDays: paidLeaveDays,
        balanceHours: money.balanceHours,
        rateMinor: money.rateMinor,
        refundMinor: state === "if_ended" ? Math.min(cap, money.refundMinor) : 0,
        state,
      });
      continue;
    }

    const monthRow = (k: number): HoursRefundRow => {
      const period = periods[k - 1];
      const charge = monthIsPaid(ledger, k) ? monthChargeMinor(ledger) : null;
      const order = charge == null ? null : orderForMonth(h.proposalId, k, company);
      const promo = charge == null ? null : paidForMonth(charge, order);
      const paid = promo ? promo.paidMinor : null;
      const hrs = monthHours(mySheets, period, workDays);
      // The paid leave still unused this month counts as hours (owner, 4 Dec): allowance less Absent / Leave days taken.
      const usedDays = Math.min(paidLeaveDays, Math.ceil(hrs.leaveHours / DEFAULT_DAY_HOURS));
      const leftDays = Math.max(0, paidLeaveDays - usedDays);
      const paidLeaveHours = r2(leftDays * DEFAULT_DAY_HOURS);
      const money = hoursRefund({ expectedHours, fixedOffHours: hrs.fixedOffHours, workedHours: hrs.workedHours, paidLeaveHours, paidMinor: paid });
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
        plan: "monthly",
        month: k,
        period,
        timesheet: hrs.label,
        paidMinor: paid,
        listMinor: charge,
        promoCode: promo?.promoCode ?? null,
        promoMinor: promo?.promoMinor ?? 0,
        refundCapMinor: paid ?? 0,
        orderRowId: order?.id ?? null,
        expectedHours,
        fixedOffHours: hrs.fixedOffHours,
        weeklyOffDays: hrs.weeklyOffDays,
        workedHours: hrs.workedHours,
        paidLeaveHours,
        paidLeaveLeftDays: leftDays,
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
  const rank: Record<HoursState, number> = { refund: 0, waiting: 1, if_ended: 2, none: 3, not_paid: 4, refunded: 5, not_started: 6 };
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || b.refundMinor - a.refundMinor || a.company.localeCompare(b.company) || a.candidate.localeCompare(b.candidate));
}
