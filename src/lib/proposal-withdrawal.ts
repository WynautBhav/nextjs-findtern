/**
 * Why an offer was withdrawn. The employer must say (3+ characters); staff may leave it out. The reason is for Findtern
 * only (admin Pipeline > Expired reasons): it is never put in a candidate's notification, email or page.
 */
export const WITHDRAW_REASON_MIN = 3;
export const WITHDRAW_REASON_MAX = 500;
export const NO_WITHDRAW_REASON = "No reason given";
/** Shown for offers Findtern closed by taking the project down (no one typed a reason). */
export const TAKEDOWN_WITHDRAW_REASON = "Project taken down by Findtern";

/** The stored text: trimmed and capped, empty is null. */
export function normalizeWithdrawReason(reason: string | null | undefined): string | null {
  return reason?.trim().slice(0, WITHDRAW_REASON_MAX) || null;
}

/** The 400 message when this role's withdraw is missing its reason, else null. */
export function withdrawReasonError(role: string, reason: string | null | undefined): string | null {
  return role === "employer" && (normalizeWithdrawReason(reason)?.length ?? 0) < WITHDRAW_REASON_MIN ? "Say why you are withdrawing this offer." : null;
}
