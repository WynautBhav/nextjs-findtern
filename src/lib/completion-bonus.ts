import { rawScore } from "./employer-candidates.ts";
import { engagementPeriods, uncoveredParts, type Period } from "./employer-timesheets.ts";
import { addDaysIso } from "./admin/payout-run.ts";
import { postpaidAnchor } from "./billing-plan.ts";
import { COMPLETION_BONUS_DEFAULT, type BandId, type CompletionBonusBands } from "./pricing-config.ts";

/** Findtern-paid cash on completion, INR paise, by the score BEFORE the +1: the admin-editable `completion_bonus_bands` (callers pass the live bands; these are the defaults). */
export type BonusBand = BandId;

/** Below 6 standard, 6 up to (not including) 8 skilled, 8 and up assured. */
export function bonusBand(scoreBefore: number | null): BonusBand {
  const s = scoreBefore ?? 0;
  return s >= 8 ? "assured" : s >= 6 ? "skilled" : "standard";
}

/**
 * THE completion bonus rule: the amount for a score (the one BEFORE the +1; unscored counts as 0), from the live bands.
 * The offer's promise and the completion's payout both call this, so they cannot differ. Defaults: below 6 ₹1,500,
 * 6 to under 8 ₹2,000, 8 and up ₹2,500.
 */
export function bonusAmountMinor(score: number | null, bands: CompletionBonusBands = COMPLETION_BONUS_DEFAULT): number {
  return bands[bonusBand(score)];
}

/**
 * The completion bonus an intern can expect, shown on the offer before they accept: the same amount the completion pays
 * (bonusAmountMinor). Null only for full-time, which pays none.
 * Once a bonus payout exists for the offer (the completion already ran, using the score before the +1), its amount
 * wins over today's score, which has since gone up.
 */
export function offerBonusMinor(
  score: number | null,
  opts: { fullTime: boolean; scheduledMinor?: number | null },
  bands: CompletionBonusBands = COMPLETION_BONUS_DEFAULT,
): number | null {
  if (opts.scheduledMinor != null && opts.scheduledMinor > 0) return opts.scheduledMinor;
  if (opts.fullTime) return null;
  return bonusAmountMinor(score !== null && Number.isFinite(score) ? score : null, bands);
}

export const bonusDueDate = (todayIst: string) => addDaysIso(todayIst, 7);

/** What a completion pays, or null when no bonus is owed (second approval, full-time, ended early). */
export function completionBonusPlan(i: {
  alreadyGranted: boolean;
  fullTime: boolean;
  ended: boolean;
  extra: Record<string, unknown>;
}, bands: CompletionBonusBands = COMPLETION_BONUS_DEFAULT): { bandId: BonusBand; amountMinor: number; scoreBefore: number | null } | null {
  if (i.alreadyGranted || i.fullTime || i.ended) return null;
  const scoreBefore = rawScore(i.extra);
  const bandId = bonusBand(scoreBefore);
  return { bandId, amountMinor: bonusAmountMinor(scoreBefore, bands), scoreBefore };
}

/**
 * Every engagement month is covered by approved sheets (legacy calendar-month sheets included).
 * An offer with no start date counts months from the IST day of the hire (`hiredAt`), the same
 * anchor billing-plan.ts uses (postpaidAnchor); with neither date there is nothing to count from.
 */
export function isEngagementComplete(
  startDate: string | null,
  months: number,
  approved: Period[],
  hiredAt?: Date | string | null,
): boolean {
  const start = postpaidAnchor(startDate, hiredAt);
  if (!start) return false;
  return engagementPeriods(start, months).every((p) => uncoveredParts(p, approved).length === 0);
}

export type CompletionBlocker = "not_hired" | "already" | "full_time" | "ended" | "incomplete";

/** Why a hire cannot be marked completed yet, or null when it can. The one rule completeInternship and the employer's button share. */
export function completionBlocker(
  p: { hired: boolean; completionBonusAt: Date | string | null; fullTime: boolean; endedAt: Date | string | null; startDate: string | null; months: number; hiredAt?: Date | string | null },
  approved: Period[],
): CompletionBlocker | null {
  if (!p.hired) return "not_hired";
  if (p.completionBonusAt) return "already";
  if (p.fullTime) return "full_time";
  if (p.endedAt) return "ended";
  return isEngagementComplete(p.startDate, p.months, approved, p.hiredAt) ? null : "incomplete";
}
