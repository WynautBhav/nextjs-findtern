/**
 * Automatic reminder types the scheduler sends. Legacy hid these from the
 * admin notification history so staff see what people sent, not the
 * machine's daily nudges.
 */
export const AUTO_NOTIFICATION_TYPES = [
  "weekly_hire_tip",
  "employer_profile_completion_nudge",
  "timesheet_reminder",
  "payment_reminder",
  "pro_renewal_reminder",
  "interview_reminder",
  "intern_onboarding_reminder",
];

/**
 * Notification types sent by the semester / CGPA verification, unpaid-offer expiry and employer subscription work.
 * Events, not nudges: they stay out of AUTO_NOTIFICATION_TYPES (the admin history shows them) and are not in
 * notify-prefs' suppressible sets, so they always `required` (fail closed). `audience` is who gets the row by default.
 */
export const SEM_NOTIFICATION_TYPES: { type: string; label: string; audience: ("intern" | "employer")[] }[] = [
  { type: "cgpa_verification_requested", label: "CGPA verification requested", audience: ["intern"] },
  { type: "cgpa_verified", label: "CGPA verified", audience: ["intern", "employer"] },
  { type: "cgpa_incorrect", label: "CGPA corrected", audience: ["intern", "employer"] },
  { type: "proposal_expired_unpaid", label: "Offer expired before payment", audience: ["employer", "intern"] },
  { type: "proposal_expired_no_reply", label: "Offer expired with no reply", audience: ["employer", "intern"] },
  { type: "interview_time_passed", label: "Interview time passed", audience: ["employer", "intern"] },
  { type: "subscription_started", label: "Findtern Pro subscription started", audience: ["employer"] },
];

/**
 * A notification link is a page on this site. The first character after "/"
 * must be a letter or digit, which rejects "//host" and "/\host" (both read
 * as another origin by browsers) and "/" followed by whitespace or controls.
 * Shared by the composer and the API route so they cannot disagree.
 */
export const NOTIFICATION_LINK_RULE = "The link must be a path on this site, like /intern/proposals.";
export function isSafeNotificationLink(link: unknown): link is string {
  return typeof link === "string" && /^\/[A-Za-z0-9][^\s\\]*$/.test(link);
}

/** One side of a send: everyone active, or a picked list of ids. */
export type AudienceSide = { all: boolean; ids: string[] };

/**
 * Normalises a composer request into per-type audiences: trims ids, drops
 * blanks and duplicates (ADP-26), and maps the older single-audience shape
 * (`recipientType` + `recipientIds` / `all`) onto the per-side one. "both"
 * with no per-side detail keeps its legacy meaning: everyone on both sides.
 */
export function normaliseAudience(input: {
  recipientType?: "intern" | "employer" | "both";
  recipientIds?: string[];
  all?: boolean;
  interns?: AudienceSide;
  employers?: AudienceSide;
}): { intern: AudienceSide | null; employer: AudienceSide | null } {
  const clean = (ids: string[] | undefined) => [...new Set((ids ?? []).map((id) => String(id ?? "").trim()).filter(Boolean))];
  const side = (s: AudienceSide | undefined | null): AudienceSide | null =>
    s && (s.all || clean(s.ids).length) ? { all: Boolean(s.all), ids: s.all ? [] : clean(s.ids) } : null;

  if (input.interns || input.employers) {
    return { intern: side(input.interns), employer: side(input.employers) };
  }
  const type = input.recipientType ?? "intern";
  if (type === "both") return { intern: { all: true, ids: [] }, employer: { all: true, ids: [] } };
  const one = side({ all: Boolean(input.all), ids: input.recipientIds ?? [] });
  return type === "intern" ? { intern: one, employer: null } : { intern: null, employer: one };
}

/** Notification type: a short slug (legacy free text, e.g. "update", "promo"). */
export function cleanNotificationType(raw: string | undefined): string {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return value || "custom";
}

/** How many people the recipient picker loads when nothing is searched. */
export const PICKER_LIMIT = 1000;
/** Searches stay short: they are for finding one person. */
export const SEARCH_LIMIT = 50;

/** The line under the picker when the list is cut short, or null when everything that matches is shown. */
export function pickerNote(shown: number, total: number, searching: boolean): string | null {
  if (searching) return shown >= SEARCH_LIMIT ? `Showing the ${SEARCH_LIMIT} newest matches. Type more of the name or email to narrow it.` : null;
  return shown < total ? `Showing ${shown.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}, search to find more.` : null;
}
