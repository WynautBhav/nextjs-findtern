import type { internOnboarding, users } from "@/lib/db/schema";
import { hideContactText } from "./contact-scrub.ts";
import { canonicalSkill } from "./data/skills.ts";
import { isSafeLink } from "./safe-url.ts";

/** Catalog skills such as "Socket.io" look like domains but are not contact. */
export const isCatalogSkill = (s: string): boolean => canonicalSkill(s) !== null;

/**
 * Reading an intern profile out of `users` + `intern_onboarding`.
 *
 * The profile is split across two tables, and most of the interesting parts
 * live in the free-form `extra_data` bag because `intern_onboarding` has no
 * columns for them - that is where the legacy server read them too
 * (`extra.findternScore`, `extra.ratings`, `extra.academics`). Every employer
 * screen needs the same handful of things - name, score, skills, academics,
 * ratings, courses - so the assembly happens here once instead of being
 * re-derived, slightly differently, on each page.
 *
 * Nothing here is defensive for its own sake: `extra_data` is `jsonb` written
 * by a form, so every field can legitimately be missing, null, or the wrong
 * type. Every read below tolerates that and yields "" / 0 / [] rather than
 * throwing mid-render.
 */

type UserRow = typeof users.$inferSelect;
type OnboardingRow = typeof internOnboarding.$inferSelect;

export type Ratings = {
  communication: number;
  coding: number;
  aptitude: number;
  interview: number;
};

export const RATING_META: readonly { key: keyof Ratings; label: string }[] = [
  { key: "communication", label: "English level" },
  { key: "coding", label: "Coding" },
  { key: "aptitude", label: "Aptitude" },
  { key: "interview", label: "AI interview" },
];

export type Course = {
  name: string;
  institution: string;
  level: string;
  completed: string;
  score: string;
};

export type Academics = {
  institution: string;
  degree: string;
  specialization: string;
  level: string;
  startYear: string;
  endYear: string;
  status: string;
  score: string;
  scoreType: string;
  courses: Course[];
};

export type CandidateProfile = {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  initials: string;
  email: string;
  city: string;
  state: string;
  /** "Bengaluru, Karnataka" - or just whichever half is filled in. */
  location: string;
  linkedinUrl: string;
  skills: string[];
  /** Findtern Score, out of 10. Zero when the intern has not been scored. */
  score: number;
  /** False when `extra_data.findternScore` was absent - zero is a real score. */
  scored: boolean;
  ratings: Ratings;
  academics: Academics | null;
  workModes: string[];
  preferredLocations: string[];
  hasLaptop: boolean | null;
  updatedAt: Date | null;
  aiFeedbackLink?: string | null;
  aiRecordingLink?: string | null;
  /**
   * The avatar route for this candidate, or null when there is no photo.
   * `attachPhotos` (lib/employer-pool) sets it for an uploaded one, which
   * needs the documents table.
   */
  photoUrl?: string | null;
};

export const MODE_LABEL: Record<string, string> = {
  onsite: "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
};

/**
 * The slice of a candidate that is safe to show any signed-in employer.
 *
 * `name` is the redacted display name (initials until hire - see
 * `displayNameOf`). Deliberately excludes Aadhaar,
 * PAN, bank details and the uploaded documents - see `guards.ts` for why those
 * needed a cross-tenant check in the first place.
 */
export type CandidateSummary = {
  id: string;
  name: string;
  initials: string;
  location: string;
  score: number;
  scored: boolean;
  skills: string[];
  ratings: Ratings;
};

export function initialsOf(first: string, last: string): string {
  // Port of the legacy `getInitialsFromName`: first letter of first and last
  // name, falling back to the first two letters of a single name ("Aarav" →
  // "AA") so the avatar code is always two characters like production (HP, AK).
  // Letters only, so a name like "<b>" never shows "<" as an initial.
  const f = first.replace(/[^\p{L}]/gu, "");
  const l = last.replace(/[^\p{L}]/gu, "");
  const a = f.charAt(0);
  const b = l ? l.charAt(0) : f.length > 1 ? f.charAt(1) : "";
  return `${a}${b}`.toUpperCase() || "?";
}

/**
 * Preferred cities as employers see them: the city part of each entry, each
 * city once ("Mumbai, Maharashtra" and "Mumbai, Gujarat" are one Mumbai;
 * QA-014). First spelling wins, order kept.
 */
export function preferredCities(locations: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of locations) {
    const city = l.split(",")[0].trim();
    const key = city.toLowerCase();
    if (!city || seen.has(key)) continue;
    seen.add(key);
    out.push(city);
  }
  return out;
}

/**
 * Does a candidate fit the wanted place? True with no wanted cities, when a
 * preferred city matches, or (with `includeRemote`) when they take remote work.
 * Remote-only interns leave their preferred locations empty, so the city test
 * alone would hide them. The candidates page runs the same rule in SQL.
 */
export function matchesPlace(
  profile: { preferredLocations: string[]; locationTypes: string[] },
  want: { cities: string[]; includeRemote: boolean },
): boolean {
  const cities = want.cities.map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (cities.length === 0) return true;
  const theirs = preferredCities(profile.preferredLocations).map((c) => c.toLowerCase());
  if (theirs.some((c) => cities.includes(c))) return true;
  return want.includeRemote && profile.locationTypes.some((t) => t.trim().toLowerCase() === "remote");
}

/**
 * What one employer is allowed to call a candidate.
 *
 * Initials everywhere, full name only after that employer hired them
 * (proposal status `hired`) - the port of the legacy
 * `getCandidateDisplayName` rule. Accepted / sent / in-cart candidates stay
 * redacted until the hire (and the payment behind it) is done. Owner call
 * (6 Nov): initials only, no extra code, even if two candidates share them.
 */
export function displayNameOf(
  profile: Pick<CandidateProfile, "fullName" | "initials"> & { id?: string },
  nameUnlocked: boolean,
): string {
  if (nameUnlocked) return profile.fullName || "Intern";
  return profile.initials && profile.initials !== "?" ? profile.initials : "Candidate";
}

/**
 * What may cross to the browser in a list for an employer: never the email,
 * LinkedIn or interview recording (no list view renders them), and the name
 * only once the candidate is hired. Pages that hand profiles to client
 * components pass them through this, so the non-bypass rule does not depend
 * on every component remembering it.
 */
export function redactForEmployer<T extends CandidateProfile>(profile: T, unlocked: boolean): T {
  const noContact = { ...profile, email: "", linkedinUrl: "", aiRecordingLink: null };
  if (unlocked) return noContact;
  // The report link is a third-party page (Incruiter) that may show the full name: locked with the name.
  return { ...noContact, firstName: "", lastName: "", fullName: "", updatedAt: null, aiFeedbackLink: null };
}

/** The AI report and recording links an employer may be given: none until the name is unlocked (paid hire). */
export function employerAiLinks<T extends { feedbackLink: string | null; recordingLink: string | null }>(links: T, unlocked: boolean): T {
  return unlocked ? links : { ...links, feedbackLink: null, recordingLink: null };
}

/**
 * CGPA and percentage (the degree score and each course's score) are a Findtern Pro feature: without an active
 * subscription they are blanked here, on the server, so they never reach the employer's browser. Callers pass the result
 * of `proAccess` (fail closed: anything but a confirmed subscription is false).
 */
export function withoutScoreUnlessPro<T extends { academics: Academics | null }>(profile: T, proActive: boolean): T {
  const a = profile.academics;
  if (proActive || !a) return profile;
  return { ...profile, academics: { ...a, score: "", scoreType: "", courses: a.courses.map((c) => ({ ...c, score: "" })) } };
}

/**
 * Intern ids this employer has hired (any project). Lives in
 * `lib/employer-visibility` (not here) so this module stays import-free and
 * unit-testable under plain node. Feed the result into `displayNameOf` so
 * every employer screen unmasks the same people.
 */

/** Build a display profile. `onboarding` may be undefined - the row is optional. */
export function toCandidateProfile(
  user: UserRow,
  onboarding?: OnboardingRow | null,
): CandidateProfile {
  const firstName = text(user.firstName);
  const lastName = text(user.lastName);
  const city = text(onboarding?.city);
  const state = text(onboarding?.state);
  const extra = (onboarding?.extraData ?? {}) as Record<string, unknown>;

  // Every caller is an employer screen: profile text stored before the contact
  // check (OA1) never shows a phone, email, link or handle.
  const shown = hideContactText(
    {
      city,
      state,
      location: [city, state].filter(Boolean).join(", "),
      skills: readSkills(onboarding?.skills),
      academics: readAcademics(extra),
      preferredLocations: stringArray(onboarding?.preferredLocations),
    },
    isCatalogSkill,
  );
  return {
    id: user.id,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`.trim() || "Intern",
    initials: initialsOf(firstName, lastName),
    email: text(user.email),
    city: shown.city,
    state: shown.state,
    location: shown.location,
    linkedinUrl: text(onboarding?.linkedinUrl),
    skills: shown.skills,
    score: readScore(extra),
    scored: rawScore(extra) !== null,
    ratings: readRatings(extra),
    academics: shown.academics,
    workModes: stringArray(onboarding?.locationTypes).map((mode) =>
      MODE_LABEL[mode.toLowerCase()] ?? mode,
    ),
    preferredLocations: shown.preferredLocations,
    hasLaptop: typeof onboarding?.hasLaptop === "boolean" ? onboarding.hasLaptop : null,
    updatedAt: onboarding?.updatedAt ?? null,
    aiFeedbackLink: safeLinkOf(extra?.aiFeedbackLink),
    aiRecordingLink: safeLinkOf(extra?.aiRecordingLink),
    // Uploaded photos only - `attachPhotos` (lib/employer-pool) sets this.
    // Saved external URLs are never served (the avatar route was an open
    // redirect while it followed them).
    photoUrl: null,
  };
}

/** A stored link, or null when blank or not http(s): it ends up in an href. */
function safeLinkOf(value: unknown): string | null {
  const v = typeof value === "string" ? value.trim() : "";
  return v && isSafeLink(v) ? v : null;
}

/**
 * Just the score, for callers that hold an `intern_onboarding` row but not the
 * matching `users` row (the checkout totals, which only need the band).
 */
export function scoreOf(onboarding?: OnboardingRow | null): number {
  return readScore((onboarding?.extraData ?? {}) as Record<string, unknown>);
}

/**
 * Skill tags.
 *
 * `intern_onboarding.skills` is `jsonb` and the legacy build wrote both bare
 * strings (`["React"]`) and objects carrying a level (`[{name, level}]`).
 * Both are still in the wild, so both are accepted. A level is never part of
 * the tag: skill levels are not shown to employers or colleges.
 */
export function readSkills(raw: unknown): string[] {
  return coerceArray(raw)
    .map((entry) => {
      if (typeof entry === "string") return entry.trim();
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        return text(record.name ?? record.skill ?? record.title);
      }
      return "";
    })
    .filter(Boolean);
}

/** Case-insensitive overlap between a candidate's tags and a wanted list. */
export function skillOverlap(candidateSkills: string[], wanted: string[]): string[] {
  if (wanted.length === 0) return [];
  const haystack = candidateSkills.map((s) => s.toLowerCase());
  return wanted.filter((want) => {
    const needle = want.trim().toLowerCase();
    if (!needle) return false;
    return haystack.some((skill) => skill === needle || skill.includes(needle));
  });
}

/* ── Internals ───────────────────────────────────────────────────────────── */

/**
 * `findternScore` as a number, or null when there is none. Legacy wrote it as
 * a number or a numeric string and read it with Number() (EMB-02), so both
 * count; anything else is "not scored".
 */
export function rawScore(extra: Record<string, unknown>): number | null {
  const raw = extra.findternScore;
  const value =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\s*\d+(\.\d+)?\s*$/.test(raw)
        ? Number(raw)
        : NaN;
  // Never above 10, whatever a legacy row or a bad import stored.
  return Number.isFinite(value) ? Math.min(10, value) : null;
}

function readScore(extra: Record<string, unknown>): number {
  const raw = rawScore(extra);
  return raw === null ? 0 : Math.max(0, Math.min(10, raw));
}

function readRatings(extra: Record<string, unknown>): Ratings {
  const raw = (extra.ratings ?? {}) as Record<string, unknown>;
  const num = (key: string) => {
    const value = Number(raw[key]);
    return Number.isFinite(value) ? value : 0;
  };
  return {
    communication: num("communication"),
    coding: num("coding"),
    aptitude: num("aptitude"),
    interview: num("interview"),
  };
}

function readAcademics(extra: Record<string, unknown>): Academics | null {
  const raw = extra.academics;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  const academics: Academics = {
    institution: text(record.institution),
    degree: text(record.degree),
    specialization: text(record.specialization),
    level: text(record.level),
    startYear: text(record.startYear),
    endYear: text(record.endYear),
    status: text(record.status),
    score: text(record.score),
    scoreType: text(record.scoreType),
    courses: readCourses(record.professionalCourses),
  };

  const hasContent =
    academics.institution ||
    academics.degree ||
    academics.specialization ||
    academics.level ||
    academics.startYear ||
    academics.endYear ||
    academics.score ||
    academics.courses.length > 0;

  return hasContent ? academics : null;
}

/**
 * Professional courses.
 *
 * `courseNamePreset` is a controlled dropdown in the legacy form and holds
 * "other" for a free-text entry, which then lives in `courseNameOther` (or the
 * older `courseNameCustom`). Reading the preset blindly would render the word
 * "Other" as a course title.
 */
function readCourses(raw: unknown): Course[] {
  return coerceArray(raw)
    .map((entry): Course | null => {
      if (!entry || typeof entry !== "object") return null;
      const record = entry as Record<string, unknown>;

      const preset = text(record.courseNamePreset);
      const presetIsOther = /^(other|others)$/i.test(preset);
      const custom = text(record.courseNameOther ?? record.courseNameCustom);
      const title = text(record.title ?? record.name);
      const name = !presetIsOther && preset ? preset : custom || title || preset;

      const course: Course = {
        name,
        institution: text(record.institution ?? record.provider),
        level: text(record.level),
        completed: text(record.completionDate ?? record.endDate),
        score: text(record.score),
      };
      return course.name || course.institution ? course : null;
    })
    .filter((course): course is Course => course !== null);
}

function stringArray(raw: unknown): string[] {
  return coerceArray(raw)
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function coerceArray(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
}
