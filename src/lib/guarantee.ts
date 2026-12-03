import { FREE_DECLINES, offerPastStart, parseOffer } from "./offer.ts";
import { isCodeVerifiedMembership } from "./intern-account.ts";

/**
 * Placement-guarantee eligibility (owner answers #7/#16, C5). One pure
 * function pair, used by the intern offer screens, the status route and the
 * admin pipeline flag so they can never disagree.
 *
 * A miss is an offer the intern turned down, or let lapse unanswered past its
 * start day. More than FREE_DECLINES misses (the 3rd, owner 3 Dec 2026) end the guarantee.
 * Only a lapsed `sent` offer counts: an `interview_scheduled` one may be stuck
 * on the employer never holding the interview. A lapse is stamped
 * `offerDetails.lapsedAt` when the row later leaves `sent` (sibling auto-expiry,
 * withdraw) and still counts. Not counted: other withdrawals or
 * expiries, admin-set "rejected" (no `declinedBy: intern` stamp).
 *
 * Owner decisions (final): only internship offers count, so a declined or
 * lapsed full-time conversion offer (`offerDetails.fullTimeOffer`) is not a
 * miss; and an offer an ADMIN closed or expired (`offerDetails.closedByAdminAt`,
 * stamped by the status route) never counts, even if its start day had passed.
 * Offers admin-closed before that stamp existed cannot be told apart.
 */
export type GuaranteeProposal = { status: string | null; offerDetails: unknown; currency?: string | null };

export function guaranteeMisses(proposals: GuaranteeProposal[], now: Date = new Date()) {
  let declined = 0;
  let lapsed = 0;
  for (const p of proposals) {
    const status = (p.status ?? "").toLowerCase();
    const od = (p.offerDetails ?? {}) as Record<string, unknown>;
    if (typeof od.closedByAdminAt === "string") continue;
    if (parseOffer(p.offerDetails, p.currency).fullTime) continue;
    if (status === "rejected" && od.declinedBy === "intern") declined += 1;
    else if (
      typeof od.lapsedAt === "string" ||
      (status === "sent" && offerPastStart(parseOffer(p.offerDetails, p.currency).startDate, now))
    ) {
      lapsed += 1;
    }
  }
  return { declined, lapsed, total: declined + lapsed };
}

/**
 * Owner rule (30 Nov 2026, made cumulative 3 Dec 2026): a student whose own "open to work" switch is off for more than
 * this many days IN TOTAL loses the guarantee. The current stretch counts from `hiddenAt` (lib/open-to-work.ts); each
 * finished stretch is added to `hiddenMsBefore` when they switch back on. Stretches that ended before 3 Dec 2026 were never
 * recorded and cannot be added (HIDDEN_TRACKED_SINCE). A profile staff hid (`hiddenByAdmin`) is not the student's choice
 * and never counts; an old "off" with no `hiddenAt` cannot be dated and does not count. Going over the limit stores the
 * end (`guaranteeEndedAt`, reason `open_to_work_off`), so it stays ended.
 */
export const HIDDEN_GUARANTEE_DAYS = 30;
export const HIDDEN_TRACKED_SINCE = "2026-12-03";
export const OPEN_TO_WORK_OFF = "open_to_work_off";
const DAY_MS = 86_400_000;

/** Milliseconds the student's own switch has been off, all recorded stretches plus the current one. */
export function hiddenMs(extraData: unknown, now: Date = new Date()): number {
  const extra = (extraData ?? {}) as Record<string, unknown>;
  const before = typeof extra.hiddenMsBefore === "number" && extra.hiddenMsBefore > 0 ? extra.hiddenMsBefore : 0;
  if (extra.openToWork !== false || extra.hiddenByAdmin === true || typeof extra.hiddenAt !== "string") return before;
  const since = Date.parse(extra.hiddenAt);
  return before + (Number.isFinite(since) ? Math.max(0, now.getTime() - since) : 0);
}

/** Whole days hidden in total, for the admin Refunds tab. */
export const hiddenDays = (extraData: unknown, now: Date = new Date()) => Math.floor(hiddenMs(extraData, now) / DAY_MS);

export function hiddenTooLong(extraData: unknown, now: Date = new Date()): boolean {
  return hiddenMs(extraData, now) > HIDDEN_GUARANTEE_DAYS * DAY_MS;
}

/** True once the guarantee is lost: the stored end, more than FREE_DECLINES misses, or open to work off too long. */
export function guaranteeEnded(extraData: unknown, misses: { total: number }, now: Date = new Date()): boolean {
  const stamp = ((extraData ?? {}) as Record<string, unknown>).guaranteeEndedAt;
  return typeof stamp === "string" || misses.total > FREE_DECLINES || hiddenTooLong(extraData, now);
}

/**
 * The one answer to "what is this intern's guarantee?", for the decline route, the offer screens, the admin tracker
 * and the new-offer email. `none`: the student joined through their college with a code (a college, TPO or drive code,
 * the roster, or the officer's approval: intern-account.ts CODE_VERIFIED_BY), which carries no Findtern guarantee,
 * so declines and lapses are never counted against them (owner, 27 Nov 2026). A college email alone is not a code.
 */
export type GuaranteeState = "active" | "ended" | "none";

export function guaranteeState(
  extraData: unknown,
  misses: { total: number },
  membership: { status: string; verifiedBy: string | null; leftAt?: Date | null } | null | undefined,
  now: Date = new Date(),
): GuaranteeState {
  if (isCodeVerifiedMembership(membership)) return "none";
  return guaranteeEnded(extraData, misses, now) ? "ended" : "active";
}

/**
 * Why a student has no guarantee, in staff words, for Master data and the pipeline. Null while it is active. Counts come
 * from guaranteeMisses, so the reason always matches the state; an acknowledged end with fewer misses counted today
 * (an offer admin-closed later) still says what ended it.
 */
export function guaranteeReason(
  state: GuaranteeState,
  misses: { declined: number; lapsed: number; total: number },
  extraData?: unknown,
  now: Date = new Date(),
): string | null {
  if (state === "none") return "Joined with a college code";
  if (state === "active") return null;
  const offAt = ((extraData ?? {}) as Record<string, unknown>).guaranteeEndReason === OPEN_TO_WORK_OFF;
  if (misses.total <= FREE_DECLINES && (offAt || hiddenTooLong(extraData, now))) return `Open to work off for more than ${HIDDEN_GUARANTEE_DAYS} days in total`;
  if (misses.total > FREE_DECLINES) {
    const parts = [misses.declined ? `${misses.declined} turned down` : "", misses.lapsed ? `${misses.lapsed} let lapse` : ""].filter(Boolean).join(", ");
    return `${misses.total} offers missed (${parts})`;
  }
  return `Turned down or let lapse more than ${FREE_DECLINES} offers`;
}

/**
 * The placement-guarantee window, in months from the AI interview. Owner set it
 * to 6 (Nov 2026; it was 12). It is stated in marketing, legal and chatbot copy
 * as plain text; `refund-window.test.ts` fails if an old window is reintroduced.
 */
export const GUARANTEE_MONTHS = 6;
