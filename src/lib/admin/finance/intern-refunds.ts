import { addMonths } from "../../guarantee-refund.ts";
import { GUARANTEE_MONTHS } from "../../guarantee.ts";
import { todayIst } from "../../offer.ts";

/**
 * Billing › Intern › Refunds (owner notebook + spec, 3 Dec 2026): one row per candidate whose 6-month guarantee has
 * started (the AI interview score went live). Status is worked out here from system facts only, never from a request
 * queue, so the table, its CSV and the Log payment route cannot disagree.
 *
 * Refunded: a refund to this candidate has settled (any amount; a partial refund closes the row).
 * Not eligible: a college account, no fee received, placed with an employer, or the guarantee ended (3+ offers declined
 * or left to lapse, hidden more than 30 days in total, or an end already stored): `guarantee.ts` decides that.
 * Eligible: everyone else. The admin may log a refund any time a row is Eligible (owner, 3 Dec 2026), for at most what
 * the candidate paid, against the fee payment on record.
 */
export type RefundStatus = "eligible" | "not_eligible" | "refunded";
export const REFUND_STATUS_LABEL: Record<RefundStatus, string> = { eligible: "Eligible", not_eligible: "Not eligible", refunded: "Refunded" };

export type RefundFacts = {
  internId: string;
  name: string;
  email: string | null;
  phone: string | null;
  promo: string | null;
  /** Joined with a college code: the college paid, there is no individual fee or guarantee. */
  college: boolean;
  /** ₹ minor received for the activation fee, promo applied, GST included. */
  paidMinor: number;
  /** The fee payment a refund is logged against (its ₹ amount caps the refund); null with no payment row. */
  payment: { rowId: string; amountMinor: number; currency: string | null } | null;
  /** When the AI score went live: the guarantee start. */
  startsAt: string | null;
  /** Offers declined or let lapse (the guarantee's misses), and internship offers received. */
  misses: number;
  received: number;
  hiddenDays: number;
  /** Hidden more than the limit in total (exact, not the rounded days). */
  hiddenOver: boolean;
  /** guaranteeState(...) === "ended", and its reason. */
  ended: boolean;
  endedWhy: string | null;
  hired: boolean;
  /** A settled refund; null when none. */
  refunded: { amountMinor: number; reference: string | null; at: string | null } | null;
  /** A refund started through the gateway and not settled. */
  inFlight: boolean;
};

export type RefundRow = RefundFacts & {
  status: RefundStatus;
  reason: string | null;
  /** Guarantee start + 6 months, India day YYYY-MM-DD. */
  refundDate: string | null;
  /** The Log payment button works on this row. */
  canLog: boolean;
  /** Why it does not, for an Eligible row (shown as the button's hint). */
  blocked: string | null;
};

export function refundRow(f: RefundFacts): RefundRow {
  const start = f.startsAt ? new Date(f.startsAt) : null;
  const refundDate = start && !Number.isNaN(start.getTime()) ? addMonths(todayIst(start), GUARANTEE_MONTHS) : null;
  const out = (status: RefundStatus, reason: string | null = null): RefundRow => {
    const blocked = status !== "eligible" ? null : !f.payment ? "No fee payment on record" : f.inFlight ? "Refund already in progress" : null;
    return { ...f, status, reason, refundDate, canLog: status === "eligible" && !blocked, blocked };
  };
  if (f.refunded) return out("refunded");
  if (f.college) return out("not_eligible", "College account");
  if (f.paidMinor <= 0) return out("not_eligible", "No fee paid");
  if (f.hired) return out("not_eligible", "Placed with an employer");
  if (f.ended) return out("not_eligible", f.endedWhy ?? "Guarantee ended");
  return out("eligible");
}

export const REFERENCE_MAX = 80;
const REFERENCE_OK = /^[A-Za-z0-9][A-Za-z0-9 _\-/.:#]*$/;

export type LogDecision =
  | { ok: true; amountMinor: number; reference: string }
  | { ok: false; error: string; status: 409 | 422 };

/** The server's check before a logged refund is saved: recomputed from the database row, never from what the browser shows. */
export function logDecision(row: RefundRow | undefined, amountMinor: unknown, reference: unknown): LogDecision {
  if (!row || row.status !== "eligible") return { ok: false, error: "This candidate is not eligible for a refund, or was already refunded. Reload the list.", status: 409 };
  if (!row.canLog || !row.payment) return { ok: false, error: row.blocked ?? "This refund cannot be logged.", status: 409 };
  const ref = typeof reference === "string" ? reference.trim() : "";
  if (ref.length < 4 || ref.length > REFERENCE_MAX || !REFERENCE_OK.test(ref)) return { ok: false, error: "Enter the bank, UPI or gateway reference ID (letters, numbers, - _ / . : #).", status: 422 };
  if (typeof amountMinor !== "number" || !Number.isInteger(amountMinor) || amountMinor <= 0) return { ok: false, error: "Enter a refund amount above ₹0.", status: 422 };
  if (amountMinor > row.payment.amountMinor) return { ok: false, error: "The refund cannot be more than the candidate paid.", status: 422 };
  return { ok: true, amountMinor, reference: ref };
}
