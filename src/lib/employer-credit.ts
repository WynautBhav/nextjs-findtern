import { orderNotes, paidOldestFirst, paysMonthOf } from "./billing-plan.ts";
import { dayDetails, engagementPeriods, uncoveredParts, type Period } from "./employer-timesheets.ts";
import { refundGstMinor } from "./refund-accounting.ts";

/**
 * Timesheet surplus (owner rule, 1 Dec 2026): when an employer has paid for a month and approves fewer hours than
 * it paid for, the difference is owed back: (hours paid - approved hours) x the offer's hourly rate. Rates are
 * GST-inclusive (offer-breakdown.ts), so the amount already carries the GST the order charged; `gstMinor` is the
 * part of it that is GST. Admin then rolls it over onto the employer's next payment or refunds it. Pure: no DB.
 */

/** Razorpay's smallest charge (₹1 / $1 in minor units): a credit never leaves less than this to pay by card. */
export const MIN_GATEWAY_MINOR = 100;

type SheetLike = { id: string; periodStart: Date | null; periodEnd: Date | null; entries: unknown };
export type CompletedMonth = { k: number; start: string; end: string; hours: number };

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The engagement months that `justApproved` finishes: every day of the month is now inside an approved sheet.
 * Hours are the approved hours of the days in the month (a day listed by two sheets counts once).
 */
export function monthsCompletedBy(anchor: string | null | undefined, months: number, approved: readonly SheetLike[], justApproved: SheetLike): CompletedMonth[] {
  if (!anchor || !justApproved.periodStart || !justApproved.periodEnd) return [];
  const sheets = approved.filter((s) => s.periodStart && s.periodEnd);
  const taken: Period[] = sheets.map((s) => ({ start: iso(s.periodStart!), end: iso(s.periodEnd!) }));
  const mine = { start: iso(justApproved.periodStart), end: iso(justApproved.periodEnd) };
  const out: CompletedMonth[] = [];
  engagementPeriods(anchor, months).forEach((p, i) => {
    if (mine.end < p.start || mine.start > p.end) return;
    if (uncoveredParts(p, taken).length > 0) return;
    const hours = new Map<string, number>();
    for (const s of sheets) {
      for (const day of dayDetails(s.entries, s.periodStart, s.periodEnd)) {
        if (day.date >= p.start && day.date <= p.end && !hours.has(day.date)) hours.set(day.date, day.hours);
      }
    }
    out.push({ k: i + 1, start: p.start, end: p.end, hours: [...hours.values()].reduce((a, b) => a + b, 0) });
  });
  return out;
}

export type Surplus = { hoursPaid: number; hoursWorked: number; rateMinor: number; amountMinor: number; gstMinor: number };

/**
 * The owner's rule. The rate is what the month was actually charged per paid hour: the offer's hourly rate, or
 * less when the month was discounted (campus drive, upfront 10%), so a refund never exceeds what was charged.
 */
export function surplusFor(input: { hoursPaid: number; hoursWorked: number; monthChargeMinor: number; currency: string }): Surplus | null {
  const { hoursPaid, hoursWorked, monthChargeMinor } = input;
  if (!(hoursPaid > 0) || !(monthChargeMinor > 0)) return null;
  const short = Math.min(hoursPaid, hoursPaid - Math.max(0, hoursWorked));
  if (!(short > 0)) return null;
  const amountMinor = Math.min(monthChargeMinor, Math.round((monthChargeMinor * short) / hoursPaid));
  if (amountMinor <= 0) return null;
  return { hoursPaid, hoursWorked, rateMinor: Math.round(monthChargeMinor / hoursPaid), amountMinor, gstMinor: refundGstMinor(amountMinor, input.currency) };
}

type LedgerLike = { plan: string; months: number; monthsPaid: number; monthlyMinor: number; totalMinor: number; feeMinor: number };

/** Whether month `k` is paid for by the employer (placementLedger in dues.ts decides what is paid). Internships only. */
export function monthIsPaid(l: LedgerLike, k: number): boolean {
  return (l.plan === "upfront" || l.plan === "monthly" || l.plan === "postpaid") && l.monthsPaid >= k;
}

/** What one month cost the employer: the monthly charge, or for an upfront hire an equal share of what it paid (the hiring fee left out). */
export function monthChargeMinor(l: LedgerLike): number | null {
  if (l.plan === "monthly" || l.plan === "postpaid") return l.monthlyMinor > 0 ? l.monthlyMinor : null;
  if (l.plan === "upfront" && l.months > 0) return Math.max(0, Math.floor((l.totalMinor - l.feeMinor) / l.months)) || null;
  return null;
}

type OrderLike = { id: string; status: string; raw: unknown; paidAt?: Date | string | null };

/** The paid order that paid month `k` of a hire: its upfront order, or the k-th order that paid one of its months. */
export function orderForMonth<T extends OrderLike>(proposalId: string, k: number, orders: readonly T[]): T | null {
  const paid = paidOldestFirst(orders);
  const first = paid.find((o) => orderNotes(o.raw).ids.includes(proposalId));
  if (!first) return null;
  const mode = orderNotes(first.raw).mode;
  if (mode !== "hiring_fee" && mode !== "monthly") return first;
  const monthOrders = paid.filter((o) => paysMonthOf(o.raw, proposalId) || (orderNotes(o.raw).mode === "monthly" && orderNotes(o.raw).ids.includes(proposalId)));
  return monthOrders[k - 1] ?? null;
}

export type CreditUse = { id: string; minor: number };

/** Which credits (oldest first) come off a payment of `payableMinor`, never more than it, and never leaving less than the gateway minimum. */
export function planCreditUse(available: readonly { id: string; amountMinor: number }[], payableMinor: number): { appliedMinor: number; uses: CreditUse[] } {
  const total = available.reduce((s, c) => s + Math.max(0, c.amountMinor), 0);
  let target = Math.min(total, Math.max(0, payableMinor));
  const rest = payableMinor - target;
  if (rest > 0 && rest < MIN_GATEWAY_MINOR) target = Math.max(0, payableMinor - MIN_GATEWAY_MINOR);
  const uses: CreditUse[] = [];
  let left = target;
  for (const c of available) {
    if (left <= 0) break;
    const minor = Math.min(left, Math.max(0, c.amountMinor));
    if (minor > 0) uses.push({ id: c.id, minor });
    left -= minor;
  }
  return { appliedMinor: target - left, uses };
}

type CreditRow = { id: string; amountMinor: number; status: string; appliedPaymentId: string | null };

/**
 * What paying an order that used `uses` does to the credit rows: each used credit is marked used by that order;
 * a credit used in part is cut to the part used and the rest becomes a new credit. Refused (nothing changes) when
 * any credit is gone, already used, or holds less than the order took: a credit is never used twice.
 */
export function planConsume(rows: readonly CreditRow[], uses: readonly CreditUse[]): { ok: true; apply: CreditUse[]; leftover: { fromId: string; minor: number }[] } | { ok: false; reason: string } {
  const apply: CreditUse[] = [];
  const leftover: { fromId: string; minor: number }[] = [];
  for (const u of uses) {
    const r = rows.find((x) => x.id === u.id);
    if (!r || r.status !== "rolled_over" || r.appliedPaymentId) return { ok: false, reason: `credit ${u.id} is no longer available` };
    if (!(u.minor > 0) || u.minor > r.amountMinor) return { ok: false, reason: `credit ${u.id} holds less than the order used` };
    apply.push({ id: r.id, minor: u.minor });
    if (r.amountMinor > u.minor) leftover.push({ fromId: r.id, minor: r.amountMinor - u.minor });
  }
  return { ok: true, apply, leftover };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Credit from Oct 2026": the month the surplus came from, for the employer's payment line. */
export function creditLabel(monthStart: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(monthStart ?? ""));
  return m ? `Credit from ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "Credit";
}

/** The credit lines an order took off its price (`raw.credit.uses`, written by checkout), with the employer-facing label. */
export function orderCredits(raw: unknown): (CreditUse & { label: string })[] {
  const credit = (raw && typeof raw === "object" ? (raw as { credit?: { uses?: unknown } }).credit : null) ?? null;
  const uses = Array.isArray(credit?.uses) ? credit.uses : [];
  return uses
    .map((u) => {
      const x = (u ?? {}) as { id?: unknown; minor?: unknown; label?: unknown };
      return { id: String(x.id ?? ""), minor: Math.round(Number(x.minor)), label: typeof x.label === "string" && x.label.trim() ? x.label.trim() : "Credit" };
    })
    .filter((u) => u.id && Number.isFinite(u.minor) && u.minor > 0);
}
