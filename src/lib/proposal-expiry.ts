import { isHiredProposal } from "./hire-status.ts";
import { offerPastStart } from "./offer.ts";

/**
 * When an offer stops being payable or answerable because its start date has begun (00:00 IST on that day, the same
 * moment unanswered offers lapse: offer.ts offerPastStart). Pure.
 *
 * Money rules, in order of importance:
 *  - `processing` and `hired` NEVER expire: the money is in flight or already settled.
 *  - An open payment order freezes expiry of an accepted offer: settlement hires only accepted|processing, so an
 *    offer that expired while its order was open would capture money with no hire.
 *  - Nothing here stamps `lapsedAt`: an employer letting an offer lapse unpaid is not a guarantee miss.
 *
 * Status `expired` already meant "the candidate accepted another offer" before this feature. A new expiry carries
 * `offerDetails.expiredReason`; a row with none is the legacy kind.
 */

export type ExpiryReason = "no_reply_past_start" | "unpaid_past_start" | "accepted_elsewhere" | "admin_closed" | "withdrawn";

export type ExpiryInput = {
  status: string | null;
  hiredAt: Date | string | null;
  offerDetails: unknown;
  currency?: string | null;
  /** Last update: stands in for the acceptance time on a legacy full-time offer that has no `offerDetails.acceptedAt`. */
  updatedAt?: Date | string | null;
  /** An unpaid employer order exists for this offer (hasOpenOrderFor). Freezes expiry. */
  hasOpenOrder?: boolean;
};

export const EXPIRY_LABEL: Record<ExpiryReason, string> = {
  no_reply_past_start: "Expired · no reply before start",
  unpaid_past_start: "Expired · not paid before start",
  accepted_elsewhere: "Closed · candidate accepted another offer",
  admin_closed: "Closed by Findtern",
  withdrawn: "Withdrawn",
};

const REASONS = new Set<string>(Object.keys(EXPIRY_LABEL));
const NOT_EXPIRED = { expired: false, reason: null, at: null } as const;

const details = (offerDetails: unknown): Record<string, unknown> =>
  offerDetails && typeof offerDetails === "object" && !Array.isArray(offerDetails) ? (offerDetails as Record<string, unknown>) : {};

const startDayOf = (offerDetails: unknown): string => String(details(offerDetails).startDate ?? "").slice(0, 10);

/** The moment the start day begins in India, as an ISO instant. */
const startMoment = (day: string): string => new Date(`${day}T00:00:00+05:30`).toISOString();

/** B13: a full-time offer has no top-level start date, so an accepted-but-unpaid one expires this many days after acceptance. */
export const FULL_TIME_UNPAID_DAYS = 14;
const DAY_MS = 86_400_000;

/** When an accepted full-time offer stops being payable (acceptance + 14 days), or null for an internship / no usable acceptance time. */
export function fullTimeUnpaidDueAt(p: Pick<ExpiryInput, "offerDetails" | "updatedAt">): Date | null {
  const d = details(p.offerDetails);
  if (!d.fullTimeOffer || typeof d.fullTimeOffer !== "object") return null;
  const accepted = Date.parse(String(d.acceptedAt ?? "")) || new Date(p.updatedAt ?? NaN).getTime();
  return Number.isFinite(accepted) ? new Date(accepted + FULL_TIME_UNPAID_DAYS * DAY_MS) : null;
}

/** The 14 days are up (the hold rule, candidate-hold.ts, reads the same moment). */
export const fullTimeUnpaidDue = (p: Pick<ExpiryInput, "offerDetails" | "updatedAt">, now: Date): boolean => {
  const due = fullTimeUnpaidDueAt(p);
  return due !== null && due.getTime() <= now.getTime();
};

/** Accepted, not hired, no open order, and the start day has begun (full-time: 14 days since acceptance): no longer payable. */
export function acceptedUnpaidExpired(p: ExpiryInput, now: Date = new Date()): boolean {
  return p.status === "accepted" && !p.hiredAt && !p.hasOpenOrder && (offerPastStart(startDayOf(p.offerDetails), now) || fullTimeUnpaidDue(p, now));
}


/** The statuses an unanswered offer can sit in. The sweeper's SQL (proposal-expiry-db.ts expireNoReplyPastStart) must list the same two. */
export const NO_REPLY_STATUSES = ["sent", "interview_scheduled"] as const;

/** Sent or interview-booked, not hired, and the start day has begun: the candidate can no longer answer it. */
export function noReplyExpired(p: Pick<ExpiryInput, "status" | "hiredAt" | "offerDetails">, now: Date = new Date()): boolean {
  return (NO_REPLY_STATUSES as readonly string[]).includes(p.status ?? "") && !p.hiredAt && offerPastStart(startDayOf(p.offerDetails), now);
}

/** Whether an offer is expired (stored or computed) and why. `at` is when: stored `expiredAt`, else the start-day boundary. */
export function expiryOf(p: ExpiryInput, now: Date = new Date()): { expired: boolean; reason: ExpiryReason | null; at: string | null } {
  if (isHiredProposal(p) || p.status === "processing") return { ...NOT_EXPIRED };

  if (p.status === "expired") {
    const d = details(p.offerDetails);
    const reason = typeof d.expiredReason === "string" && REASONS.has(d.expiredReason) ? (d.expiredReason as ExpiryReason) : "accepted_elsewhere";
    const at = typeof d.expiredAt === "string" && !Number.isNaN(Date.parse(d.expiredAt)) ? d.expiredAt : null;
    return { expired: true, reason, at };
  }

  const day = startDayOf(p.offerDetails);
  if (p.status === "accepted" && acceptedUnpaidExpired(p, now)) {
    return { expired: true, reason: "unpaid_past_start", at: offerPastStart(day, now) ? startMoment(day) : fullTimeUnpaidDueAt(p)!.toISOString() };
  }
  if (noReplyExpired(p, now)) return { expired: true, reason: "no_reply_past_start", at: startMoment(day) };
  return { ...NOT_EXPIRED };
}

/**
 * The status a screen should show: `expired` for an offer that is expired, stored or not yet swept (expiryOf's rules, so an open
 * payment order, `processing` and `hired` keep their meaning); otherwise the stored status. The stored one still decides actions.
 */
export function effectiveProposalStatus(p: ExpiryInput, now: Date = new Date()): string {
  return expiryOf(p, now).expired ? "expired" : (p.status ?? "");
}

/** The offerDetails keys a new expiry writes (alongside status `expired`). Never `lapsedAt`. */
export function expiredStamp(reason: ExpiryReason, now: Date = new Date()): { expiredReason: ExpiryReason; expiredAt: string } {
  return { expiredReason: reason, expiredAt: now.toISOString() };
}

/**
 * The offerDetails keys a no-reply expiry writes. `lapsedAt` only for a `sent` offer: guarantee.ts counts a lapsed `sent`
 * offer as a miss on read, and that count must not change when the status is persisted (an `interview_scheduled` one never
 * counted, so it gets none). The unpaid expiry never stamps it: an employer not paying is not the candidate's miss.
 */
export function noReplyStamp(status: string, now: Date = new Date()): { expiredReason: ExpiryReason; expiredAt: string; lapsedAt?: string } {
  return { ...expiredStamp("no_reply_past_start", now), ...(status === "sent" ? { lapsedAt: now.toISOString() } : {}) };
}

/**
 * Why an offer cannot be withdrawn, or null when it can. An expired offer (stored `expired`, or one the clock has expired
 * but the sweeper has not persisted yet) is already closed: withdrawing it would email the candidate about an offer that
 * lapsed and overwrite the expiry reason. The employer re-proposes instead. Every withdraw entry point reads this one rule.
 */
export function withdrawRefusal(p: Pick<ExpiryInput, "status" | "hiredAt" | "offerDetails">, now: Date = new Date()): string | null {
  return expiryOf(p, now).expired ? "This offer has expired, so it can't be withdrawn. Send a new proposal instead." : null;
}
