/**
 * Admin Master data (/admin/master-data): one row per student, employer and college, with the follow-up calls (Call 1 /
 * Call 2, students and employers only) and nudge counts. Pure (relative imports only), so the page, the table, the CSV and
 * the tests share one definition: every card is `countWhere(rows, filters)`, the same predicate the table filters with.
 * Default order: newest first by signup / created date. (Heat lives on the pipelines, lib/admin/heat.ts.)
 */

import { csvCell, istStamp } from "../college/master-row.ts";
import { aiStatusLabel } from "./intern-columns.ts";
import { MEETING_STAGES, type MeetingStage } from "./meeting-stage.ts";
import { followUpText, latestCall, type FollowUp, type FollowUpTarget } from "./follow-ups.ts";
import type { PipelineType } from "./proposal-pipeline.ts";
import type { EmailContent } from "../emails.ts";
import { templated } from "../mail-templates/core.ts";

// ── Nudges ───────────────────────────────────────────────────────────────

/** TPO = college_nudges rows (a placement officer's chase); Findtern = notifications of type 'nudge' sent from the admin. */
/** Master data shows only their sum ("Nudge number") and the last one ("Last nudge"). */
export type NudgeTally = { tpo: number; findtern: number; last: string | null };
export const NO_NUDGES: NudgeTally = { tpo: 0, findtern: 0, last: null };
export type NudgeSourceRow = { targetId: string; source: "tpo" | "findtern"; n: number; last: Date | string | null };

/** One tally per target from the grouped SQL rows (master-data.ts loadNudgeRows). */
export function nudgeTallies(rows: NudgeSourceRow[]): Map<string, NudgeTally> {
  const out = new Map<string, NudgeTally>();
  for (const r of rows) {
    const cur = out.get(r.targetId) ?? { ...NO_NUDGES };
    cur[r.source] += Number(r.n) || 0;
    const last = r.last ? new Date(r.last).toISOString() : null;
    if (last && (!cur.last || last > cur.last)) cur.last = last;
    out.set(r.targetId, cur);
  }
  return out;
}
export const nudgeTotal = (n: NudgeTally) => n.tpo + n.findtern;

/** The email half of a Master data nudge: the admin's own title and message, and a button to the dashboard when the
 * site has a public origin (`url` null = no button). */
export const nudgeEmail = templated("adminNudge", (o: { name: string; title: string; message: string; url: string | null }): EmailContent => ({
  subject: `${o.title} | Findtern`,
  heading: o.title,
  greeting: `Hi ${o.name || "there"},`,
  lines: o.message.split(/\n\s*\n/).map((l) => l.trim()).filter(Boolean),
  ...(o.url ? { cta: { label: "Open your dashboard", url: o.url } } : {}),
}));

/** What the drawer says after a nudge (/api/admin/nudge's result), never more than happened. */
export function nudgeOutcome(r: { inApp: boolean; emailed: boolean; emailFailed: boolean }): string {
  if (!r.inApp) return "Not sent. Try again.";
  if (r.emailed) return "Nudge sent: in-app and email.";
  if (r.emailFailed) return "In-app sent; the email failed.";
  return "In-app sent; no email went out (mail is off or there is no address).";
}

// ── Rows ─────────────────────────────────────────────────────────────────

/**
 * Offers by the Proposal pipeline's buckets (proposal-pipeline.ts proposalPipelineStatus) and, for Accepted, its pay split
 * (acceptedPayOf: unpaid = waiting on payment, the sidebar badge's set; processing = payment under way, not unpaid). The
 * buckets add up to `sent`; accepted = unpaid + processing. By type (proposalTypeOf): internship + fullTime = sent.
 */
export type OfferTally = { sent: number; pending: number; accepted: number; unpaid: number; processing: number; hired: number; rejected: number; withdrawn: number; expired: number; internship: number; fullTime: number };
/** Meetings by the Meeting pipeline's stages (meeting-stage.ts meetingStage): sent = waiting for a reply, accepted = upcoming. */
export type MeetTally = { total: number } & Record<MeetingStage, number>;
export const NO_OFFERS: OfferTally = { sent: 0, pending: 0, accepted: 0, unpaid: 0, processing: 0, hired: 0, rejected: 0, withdrawn: 0, expired: 0, internship: 0, fullTime: 0 };
export const NO_MEETS: MeetTally = { total: 0, sent: 0, accepted: 0, completed: 0, expired: 0, withdrawn: 0 };

export type OfferBucketIn = { bucket: "pending" | "accepted" | "hired" | "rejected" | "withdrawn" | "expired"; pay: "unpaid" | "processing" | null; type: PipelineType };
export function offerTally(offers: OfferBucketIn[]): OfferTally {
  const t = { ...NO_OFFERS };
  for (const o of offers) {
    t.sent += 1;
    t[o.bucket] += 1;
    if (o.pay) t[o.pay] += 1;
    t[o.type === "fulltime" ? "fullTime" : "internship"] += 1;
  }
  return t;
}

export type CollegePlacement = { offers: number; internshipOffers: number; fullTimeOffers: number; placed: number; placedInternship: number; placedFullTime: number };
/**
 * Per college, from the Students tab's own offer facts (loadOfferFacts) joined to its intern members: offers by type, and
 * distinct students with a hired offer of that type (a PPO is a full-time offer). A student hired both ways counts once
 * in `placed` and once in each type, so each type is at most `placed`.
 */
export function collegePlacement(members: { collegeId: string; internId: string }[], facts: { internId: string; type: PipelineType; hired: boolean }[]): Map<string, CollegePlacement> {
  const factsBy = Map.groupBy(facts, (f) => f.internId);
  const out = new Map<string, CollegePlacement>();
  for (const m of members) {
    const t = out.get(m.collegeId) ?? { offers: 0, internshipOffers: 0, fullTimeOffers: 0, placed: 0, placedInternship: 0, placedFullTime: 0 };
    const mine = factsBy.get(m.internId) ?? [];
    t.offers += mine.length;
    t.internshipOffers += mine.filter((f) => f.type === "internship").length;
    t.fullTimeOffers += mine.filter((f) => f.type === "fulltime").length;
    const hiredAs = (type: PipelineType) => mine.some((f) => f.hired && f.type === type);
    if (mine.some((f) => f.hired)) t.placed += 1;
    if (hiredAs("internship")) t.placedInternship += 1;
    if (hiredAs("fulltime")) t.placedFullTime += 1;
    out.set(m.collegeId, t);
  }
  return out;
}
export function meetTally(stages: string[]): MeetTally {
  const t = { ...NO_MEETS };
  for (const s of stages) {
    t.total += 1;
    if ((MEETING_STAGES as readonly string[]).includes(s)) t[s as MeetingStage] += 1;
  }
  return t;
}

export type Stage = "signup" | "profile" | "interviewed" | "offer" | "hired";
export const STAGE_LABEL: Record<Stage, string> = { signup: "Signed up", profile: "Profile complete", interviewed: "AI interviewed", offer: "Has an offer", hired: "Hired" };
/**
 * The Furthest step filter says what each step leaves out, so "AI interviewed" here (no offer yet) is not read as the
 * dashboard's "AI interviewed" stop (everyone who got that far, offers and hires included) or "AI interview: completed".
 */
export const STAGE_FILTER_LABEL: Record<Stage, string> = {
  signup: "Furthest step: signed up, profile not done",
  profile: "Furthest step: profile done, no AI interview",
  interviewed: "Furthest step: AI interviewed, no offer yet",
  offer: "Furthest step: has an offer, not hired",
  hired: "Furthest step: hired",
};
/** The furthest step a student reached, the dashboard funnel's order. */
export function stageOf(s: { hired: boolean; offers: number; aiStatus: string; profileComplete: boolean }): Stage {
  return s.hired ? "hired" : s.offers > 0 ? "offer" : s.aiStatus === "completed" ? "interviewed" : s.profileComplete ? "profile" : "signup";
}

export type HiredKinds = { internship: boolean; fullTime: boolean; ppo: boolean };

export type StudentRow = {
  id: string; name: string; email: string | null; phone: string | null;
  college: string | null; city: string | null;
  accountType: "college" | "individual" | null; profileComplete: boolean; profilePct: number;
  aiStatus: string; score: number | null; track: "tech" | "non_tech" | null; openToWork: boolean;
  offers: OfferTally; meetings: MeetTally; hired: HiredKinds;
  lastSeenAt: string | null; activityHidden: boolean; online: boolean; createdAt: string | null;
  stage: Stage; nudges: NudgeTally; followUp: FollowUp;
  /** guaranteeState after the AI interview (null before it) and guaranteeReason when it is not active. */
  guarantee: "active" | "ended" | "none" | null; guaranteeWhy: string | null;
};

export type EmployerRow = {
  id: string; company: string; contact: string | null; email: string | null; phone: string | null; city: string | null;
  emailVerified: boolean; fte: string; active: boolean; frozen: boolean;
  pro: string; viaDrive: boolean; inDriveNow: boolean;
  projectsTotal: number; projectsOpen: number; offers: OfferTally; meetings: MeetTally;
  /** Presence as the dashboard reads it (user_presence, hidden when show_activity is off). */
  lastActiveAt: string | null; activityHidden: boolean; createdAt: string | null; nudges: NudgeTally; followUp: FollowUp;
};

/** TPO = the college's most recent active login (college_admins has no phone). Drives as the TPO portal splits them
 * (driveWindow): active = live or upcoming, past = ended or turned off. */
export type CollegeRow = {
  id: string; name: string; city: string | null; partner: boolean;
  tpoName: string | null; tpoEmail: string | null; tpoPhone: string | null; tpoCount: number;
  students: number; seatsBought: number; seatsUsed: number; activeDrives: number; pastDrives: number;
  notInterviewed: number; lastTpoAt: string | null;
  nudgesSent: number; lastNudgeAt: string | null; createdAt: string | null;
} & CollegePlacement;

export type AnyRow = StudentRow | EmployerRow | CollegeRow;

// ── Filters ──────────────────────────────────────────────────────────────

export type Option = { value: string; label: string };
export type FilterDef<R> = { key: string; label: string; options: (rows: R[]) => Option[]; test: (r: R, v: string) => boolean };
export type Filters = Record<string, string>;

const opts = (pairs: [string, string][]): (() => Option[]) => () => pairs.map(([value, label]) => ({ value, label }));
const distinct = (vals: (string | null)[], none: string): Option[] => {
  const set = [...new Set(vals.map((v) => v ?? ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  return set.map((v) => ({ value: v || "__none", label: v || none }));
};
const eqOrNone = (val: string | null, v: string) => (v === "__none" ? !val : val === v);
const yesNo = (b: boolean, v: string) => (v === "yes" ? b : !b);
const FU_OPTIONS: Option[] = [
  { value: "nothing", label: "Not called yet" },
  { value: "call1", label: "Call 1 done" },
  { value: "call2", label: "Call 2 done" },
];
/** The Follow-up filter. "Not called yet" = no call (Call 2 needs Call 1, so: no Call 1). Nudges are not follow-ups. */
export function followUpMatches(f: FollowUp, v: string): boolean {
  switch (v) {
    case "nothing": return !f.call1 && !f.call2;
    case "call1": return f.call1 !== null;
    case "call2": return f.call2 !== null;
    default: return true;
  }
}
const FU_FILTER: FilterDef<{ followUp: FollowUp }> = { key: "followUp", label: "Follow-up", options: () => FU_OPTIONS, test: (r, v) => followUpMatches(r.followUp, v) };

export const anyHired = (h: HiredKinds) => h.internship || h.fullTime || h.ppo;

/** The Pipeline's offer buckets (offerTally), in its order and words. */
const OFFER_STATUS: [keyof OfferTally, string][] = [["pending", "pending"], ["accepted", "accepted"], ["hired", "hired"], ["rejected", "rejected"], ["withdrawn", "withdrawn"], ["expired", "expired"]];
/** The Meetings page's stages (meeting-stage.ts): sent = waiting for a reply, accepted = upcoming. */
const MEET_STATUS: [MeetingStage, string][] = [["sent", "waiting for reply"], ["accepted", "upcoming"], ["completed", "completed"], ["expired", "expired"], ["withdrawn", "withdrawn"]];
/** Values saved in views before 30 Nov 2026 still open the same students. */
const OLD_OFFER_VALUE: Record<string, (t: OfferTally) => boolean> = { any: (t) => t.sent > 0, waiting: (t) => t.pending > 0, unpaid: (t) => t.unpaid > 0, none: (t) => t.sent === 0 };
const OLD_MEET_VALUE: Record<string, (t: MeetTally) => boolean> = { booked: (t) => t.accepted > 0, waiting: (t) => t.sent > 0, done: (t) => t.completed > 0, none: (t) => t.total === 0 };
const hasOffer = (t: OfferTally, v: string) => (OFFER_STATUS.some(([k]) => k === v) ? t[v as keyof OfferTally] > 0 : (OLD_OFFER_VALUE[v]?.(t) ?? false));
const hasMeeting = (t: MeetTally, v: string) => (MEET_STATUS.some(([k]) => k === v) ? t[v as MeetingStage] > 0 : (OLD_MEET_VALUE[v]?.(t) ?? false));

/** "Internship", "Full-time" (direct or PPO) or "Both", from the offers the student received; blank without one. */
export function offerTypeText(t: OfferTally): string {
  return t.internship && t.fullTime ? "Both" : t.internship ? "Internship" : t.fullTime ? "Full-time" : "";
}

export const STUDENT_FILTERS: FilterDef<StudentRow>[] = [
  FU_FILTER as FilterDef<StudentRow>,
  { key: "stage", label: "Furthest step", options: opts(Object.entries(STAGE_FILTER_LABEL)), test: (r, v) => r.stage === v },
  { key: "accountType", label: "Account type", options: opts([["college", "College"], ["individual", "Individual"], ["unset", "Not chosen"]]), test: (r, v) => (v === "unset" ? r.accountType === null : r.accountType === v) },
  { key: "college", label: "College", options: (rows) => distinct(rows.map((r) => r.college), "No college"), test: (r, v) => eqOrNone(r.college, v) },
  { key: "profile", label: "Profile", options: opts([["complete", "Profile complete"], ["incomplete", "Profile incomplete"]]), test: (r, v) => yesNo(r.profileComplete, v === "complete" ? "yes" : "no") },
  { key: "ai", label: "AI interview", options: opts(["not_applied", "applied", "sent", "expired", "completed"].map((s) => [s, `AI interview: ${aiStatusLabel(s).toLowerCase()}`])), test: (r, v) => r.aiStatus === v },
  { key: "track", label: "Tech or non-tech", options: opts([["tech", "Tech"], ["non_tech", "Non-tech"], ["unknown", "Not interviewed"]]), test: (r, v) => (v === "unknown" ? r.track === null : r.track === v) },
  { key: "openToWork", label: "Open to work", options: opts([["yes", "Open to work"], ["no", "Not open to work"]]), test: (r, v) => yesNo(r.openToWork, v) },
  { key: "offers", label: "Offers", options: opts(OFFER_STATUS.map(([k, l]) => [k, `Offer: ${l}`])), test: (r, v) => hasOffer(r.offers, v) },
  { key: "meetings", label: "Meetings", options: opts(MEET_STATUS.map(([k, l]) => [k, `Meeting: ${l}`])), test: (r, v) => hasMeeting(r.meetings, v) },
  { key: "hired", label: "Hired", options: opts([["internship", "Hired: internship"], ["full_time", "Hired: full-time (incl. PPO)"]]), test: (r, v) => (v === "internship" ? r.hired.internship : v === "ppo" ? r.hired.ppo : v === "any" ? anyHired(r.hired) : v === "none" ? !anyHired(r.hired) : v === "full_time" ? r.hired.fullTime || r.hired.ppo : false) },
  { key: "guarantee", label: "Guarantee", options: opts([["active", "Guarantee active"], ["ended", "Guarantee ended"], ["none", "No guarantee (college code)"], ["unset", "Before AI interview"]]), test: (r, v) => (v === "unset" ? r.guarantee === null : r.guarantee === v) },
  { key: "city", label: "City", options: (rows) => distinct(rows.map((r) => r.city), "City not given"), test: (r, v) => eqOrNone(r.city, v) },
];

export const PRO_LABEL: Record<string, string> = { active: "Active", expiring: "Expiring", expired: "Expired", revoked: "Revoked", none: "None" };
export const FTE_LABEL: Record<string, string> = { none: "Not applied", applied: "Applied", approved: "Approved" };

export const EMPLOYER_FILTERS: FilterDef<EmployerRow>[] = [
  FU_FILTER as FilterDef<EmployerRow>,
  { key: "standing", label: "Standing", options: opts([["active", "Active"], ["frozen", "Frozen"], ["off", "Switched off"]]), test: (r, v) => (v === "active" ? r.active && !r.frozen : v === "frozen" ? r.frozen : !r.active) },
  { key: "pro", label: "Findtern Pro", options: opts(Object.entries(PRO_LABEL).map(([k, l]) => [k, `Pro: ${l.toLowerCase()}`])), test: (r, v) => r.pro === v },
  { key: "fte", label: "International FTE", options: opts(Object.entries(FTE_LABEL).map(([k, l]) => [k, `FTE: ${l.toLowerCase()}`])), test: (r, v) => r.fte === v },
  { key: "drive", label: "Via drive", options: opts([["yes", "Joined a drive"], ["now", "In a drive now"], ["no", "Never in a drive"]]), test: (r, v) => (v === "now" ? r.inDriveNow : yesNo(r.viaDrive, v)) },
  { key: "projects", label: "Projects", options: opts([["open", "Has an open project"], ["open-no-offer", "Open project, no offers"], ["none", "No projects"]]), test: (r, v) => (v === "open" ? r.projectsOpen > 0 : v === "none" ? r.projectsTotal === 0 : r.projectsOpen > 0 && r.offers.sent === 0) },
  { key: "offers", label: "Offers", options: opts([["waiting", "Offers waiting for a reply"], ["unpaid", "Accepted, waiting on payment"], ["hired", "Has hired"], ["none", "No offers sent"]]), test: (r, v) => (v === "waiting" ? r.offers.pending > 0 : v === "unpaid" ? r.offers.unpaid > 0 : v === "hired" ? r.offers.hired > 0 : r.offers.sent === 0) },
  { key: "verified", label: "Email verified", options: opts([["yes", "Email verified"], ["no", "Email not verified"]]), test: (r, v) => yesNo(r.emailVerified, v) },
];

export const COLLEGE_FILTERS: FilterDef<CollegeRow>[] = [
  { key: "partner", label: "Partner", options: opts([["yes", "Partner"], ["no", "Not a partner"]]), test: (r, v) => yesNo(r.partner, v) },
  { key: "seats", label: "Seats", options: opts([["bought", "Seats bought"], ["unused", "Half or more unused"], ["none", "No seats bought"]]), test: (r, v) => (v === "bought" ? r.seatsBought > 0 : v === "none" ? r.seatsBought === 0 : r.seatsBought > 0 && (r.seatsBought - r.seatsUsed) * 2 >= r.seatsBought) },
  { key: "drive", label: "Drives", options: opts([["active", "Has an active drive"], ["any", "Has any drive"], ["none", "No drives"]]), test: (r, v) => (v === "active" ? r.activeDrives > 0 : v === "any" ? r.activeDrives + r.pastDrives > 0 : r.activeDrives + r.pastDrives === 0) },
  { key: "tpo", label: "TPO login", options: opts([["yes", "Has a TPO login"], ["no", "No TPO login"]]), test: (r, v) => yesNo(r.tpoCount > 0, v) },
];

/** Every word must appear in the row's search text. */
export function matchesSearch(hay: (string | null)[], q: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = hay.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}
export const searchText = {
  students: (r: StudentRow) => [r.name, r.email, r.phone, r.college, r.city],
  employers: (r: EmployerRow) => [r.company, r.contact, r.email, r.phone, r.city],
  colleges: (r: CollegeRow) => [r.name, r.city, r.tpoName, r.tpoEmail],
};

/** The one filter rule: the table's rows and every KPI count go through it. Unknown keys and blank values filter nothing. */
export function applyFilters<R>(rows: R[], defs: FilterDef<R>[], f: Filters, q = "", hay?: (r: R) => (string | null)[]): R[] {
  const active = defs.filter((d) => f[d.key]);
  return rows.filter((r) => active.every((d) => d.test(r, f[d.key])) && (!q.trim() || !hay || matchesSearch(hay(r), q)));
}
export const countWhere = <R,>(rows: R[], defs: FilterDef<R>[], f: Filters) => applyFilters(rows, defs, f).length;

/** The KPI cards: each one a filter set, counted with applyFilters. */
export type Kpi = { key: string; label: string; hint: string; filters: Filters };
/** Students and employers: the follow-up calls. */
export const KPIS: Kpi[] = [
  { key: "all", label: "Total", hint: "Every record on this tab", filters: {} },
  { key: "open", label: "Not called yet", hint: "No Call 1 yet", filters: { followUp: "nothing" } },
  { key: "call1", label: "Call 1 done", hint: "First call marked", filters: { followUp: "call1" } },
  { key: "call2", label: "Call 2 done", hint: "Second call marked", filters: { followUp: "call2" } },
];
/** Colleges have no follow-ups: their cards are drives, seats and TPO logins. */
export const COLLEGE_KPIS: Kpi[] = [
  KPIS[0],
  { key: "active", label: "With an active drive", hint: "A drive live now or upcoming", filters: { drive: "active" } },
  { key: "unused", label: "Seats half unused", hint: "Half or more bought seats unused", filters: { seats: "unused" } },
  { key: "noTpo", label: "No TPO login", hint: "Nobody from the college can sign in", filters: { tpo: "no" } },
];
export const kpisFor = (tab: TabKey): Kpi[] => (tab === "colleges" ? COLLEGE_KPIS : KPIS);

// ── Columns ──────────────────────────────────────────────────────────────

export type ColKind = "text" | "number" | "date" | "special";
export type ColumnDef<R> = {
  key: string; label: string; group: string; kind: ColKind;
  /** The cell as plain text: the table's title and the CSV cell. Missing is "". */
  text: (r: R) => string;
  sort: (r: R) => string | number | null;
};

const dateText = (iso: string | null) => (iso ? istStamp(iso) : "");
const dateSort = (iso: string | null) => (iso ? Date.parse(iso) : null);
const yes = (b: boolean) => (b ? "Yes" : "No");
const lc = (s: string | null) => (s ? s.toLowerCase() : null);
const num = <R,>(key: string, label: string, group: string, get: (r: R) => number): ColumnDef<R> => ({ key, label, group, kind: "number", text: (r) => String(get(r)), sort: get });
const txt = <R,>(key: string, label: string, group: string, get: (r: R) => string | null): ColumnDef<R> => ({ key, label, group, kind: "text", text: (r) => get(r) ?? "", sort: (r) => lc(get(r)) });
const date = <R,>(key: string, label: string, group: string, get: (r: R) => string | null): ColumnDef<R> => ({ key, label, group, kind: "date", text: (r) => dateText(get(r)), sort: (r) => dateSort(get(r)) });

export function offerText(o: OfferTally): string {
  if (!o.sent) return "";
  return [`${o.sent} sent`, o.pending && `${o.pending} pending`, o.unpaid && `${o.unpaid} waiting on payment`, o.processing && `${o.processing} payment under way`, o.hired && `${o.hired} hired`, o.rejected && `${o.rejected} rejected`, o.expired && `${o.expired} expired`, o.withdrawn && `${o.withdrawn} withdrawn`].filter(Boolean).join(" · ");
}
export function meetText(m: MeetTally): string {
  if (!m.total) return "";
  return [`${m.total} total`, m.sent && `${m.sent} waiting`, m.accepted && `${m.accepted} upcoming`, m.completed && `${m.completed} completed`, m.expired && `${m.expired} expired`, m.withdrawn && `${m.withdrawn} withdrawn`].filter(Boolean).join(" · ");
}
export function hiredText(h: HiredKinds): string {
  return [h.internship && "Internship", h.fullTime && "Full-time", h.ppo && "PPO"].filter(Boolean).join(" · ");
}
const ACCOUNT_LABEL = { college: "College", individual: "Individual" } as const;
const TRACK_LABEL = { tech: "Tech", non_tech: "Non-tech" } as const;

const fuStatusCol = <R extends { followUp: FollowUp }>(): ColumnDef<R> => ({ key: "followUp", label: "Follow-up", group: "Follow-up", kind: "special", text: (r) => followUpText(r.followUp), sort: (r) => (r.followUp.call1 ? 1 : 0) + (r.followUp.call2 ? 2 : 0) });
const fuNoteCol = <R extends { followUp: FollowUp }>(): ColumnDef<R> => txt<R>("followUpNote", "Call note", "Follow-up", (r) => latestCall(r.followUp)?.note ?? null);
const fuAtCol = <R extends { followUp: FollowUp }>(): ColumnDef<R> => date<R>("followUpAt", "Last call", "Follow-up", (r) => latestCall(r.followUp)?.at ?? null);

/** "Active", "Ended: 4 offers missed (…)", "None: joined with a college code", or not started before the AI interview. */
export function guaranteeText(r: Pick<StudentRow, "guarantee" | "guaranteeWhy">): string {
  if (r.guarantee === null) return "Starts after AI interview";
  if (r.guarantee === "active") return "Active";
  const why = r.guaranteeWhy ? `: ${r.guaranteeWhy.charAt(0).toLowerCase()}${r.guaranteeWhy.slice(1)}` : "";
  return `${r.guarantee === "ended" ? "Ended" : "None"}${why}`;
}
const GUARANTEE_ORDER = { active: 0, ended: 1, none: 2 } as const;

export const STUDENT_COLUMNS: ColumnDef<StudentRow>[] = [
  { key: "name", label: "Name", group: "Student", kind: "special", text: (r) => r.name, sort: (r) => r.name.toLowerCase() },
  txt("email", "Email", "Student", (r) => r.email),
  txt("phone", "Phone", "Student", (r) => r.phone),
  txt("college", "College", "Student", (r) => r.college),
  txt("city", "City", "Student", (r) => r.city),
  txt("accountType", "Account type", "Student", (r) => (r.accountType ? ACCOUNT_LABEL[r.accountType] : "Not chosen")),
  { key: "profile", label: "Profile", group: "Journey", kind: "text", text: (r) => (r.profileComplete ? "Complete" : `${r.profilePct}%`), sort: (r) => (r.profileComplete ? 101 : r.profilePct) },
  txt("stage", "Furthest step", "Journey", (r) => STAGE_LABEL[r.stage]),
  txt("aiStatus", "AI interview", "Journey", (r) => aiStatusLabel(r.aiStatus)),
  { key: "score", label: "Findtern score", group: "Journey", kind: "number", text: (r) => (r.score === null ? "" : r.score.toFixed(1)), sort: (r) => r.score },
  txt("track", "Tech or non-tech", "Journey", (r) => (r.track ? TRACK_LABEL[r.track] : "")),
  txt("openToWork", "Open to work", "Journey", (r) => yes(r.openToWork)),
  { key: "offers", label: "Offers", group: "Placement", kind: "text", text: (r) => offerText(r.offers), sort: (r) => (r.offers.sent ? r.offers.sent : null) },
  txt("offerType", "Internship or full-time", "Placement", (r) => offerTypeText(r.offers)),
  num("internshipOffers", "Internship offers", "Placement", (r) => r.offers.internship),
  num("fullTimeOffers", "Full-time offers", "Placement", (r) => r.offers.fullTime),
  { key: "meetings", label: "Meetings", group: "Placement", kind: "text", text: (r) => meetText(r.meetings), sort: (r) => (r.meetings.total ? r.meetings.total : null) },
  { key: "hired", label: "Hired", group: "Placement", kind: "text", text: (r) => hiredText(r.hired), sort: (r) => (anyHired(r.hired) ? hiredText(r.hired).toLowerCase() : null) },
  { key: "guarantee", label: "Guarantee", group: "Placement", kind: "text", text: guaranteeText, sort: (r) => (r.guarantee === null ? null : GUARANTEE_ORDER[r.guarantee]) },
  { key: "lastSeenAt", label: "Last seen", group: "Activity", kind: "date", text: (r) => (r.activityHidden ? "Hidden" : r.lastSeenAt ? dateText(r.lastSeenAt) : "Never"), sort: (r) => dateSort(r.lastSeenAt) },
  date("createdAt", "Signed up", "Activity", (r) => r.createdAt),
  num("nudges", "Nudge number", "Activity", (r) => nudgeTotal(r.nudges)),
  date("lastNudgedAt", "Last nudge", "Activity", (r) => r.nudges.last),
  fuStatusCol(), fuNoteCol(), fuAtCol(),
];

export const EMPLOYER_COLUMNS: ColumnDef<EmployerRow>[] = [
  { key: "company", label: "Company", group: "Company", kind: "special", text: (r) => r.company, sort: (r) => r.company.toLowerCase() },
  txt("contact", "Contact", "Company", (r) => r.contact),
  txt("email", "Email", "Company", (r) => r.email),
  txt("phone", "Phone", "Company", (r) => r.phone),
  txt("city", "City", "Company", (r) => r.city),
  txt("emailVerified", "Email verified", "Account", (r) => yes(r.emailVerified)),
  txt("fte", "International FTE", "Account", (r) => FTE_LABEL[r.fte] ?? r.fte),
  { key: "standing", label: "Standing", group: "Account", kind: "text", text: (r) => (r.frozen ? "Frozen" : r.active ? "Active" : "Switched off"), sort: (r) => (r.frozen ? 2 : r.active ? 0 : 1) },
  txt("pro", "Findtern Pro", "Account", (r) => PRO_LABEL[r.pro] ?? r.pro),
  txt("viaDrive", "Via drive", "Account", (r) => (r.inDriveNow ? "In a drive now" : r.viaDrive ? "Yes" : "No")),
  { key: "projects", label: "Projects", group: "Hiring", kind: "text", text: (r) => (r.projectsTotal ? `${r.projectsTotal} total · ${r.projectsOpen} open` : ""), sort: (r) => (r.projectsTotal ? r.projectsOpen * 1000 + r.projectsTotal : null) },
  num("offersSent", "Offers sent", "Hiring", (r) => r.offers.sent),
  num("internshipOffers", "Internship offers", "Hiring", (r) => r.offers.internship),
  num("fullTimeOffers", "Full-time offers", "Hiring", (r) => r.offers.fullTime),
  num("offersWaiting", "Pending", "Hiring", (r) => r.offers.pending),
  num("offersAccepted", "Accepted", "Hiring", (r) => r.offers.accepted),
  num("unpaid", "Waiting on payment", "Hiring", (r) => r.offers.unpaid),
  num("hires", "Hired", "Hiring", (r) => r.offers.hired),
  { key: "meetings", label: "Meetings", group: "Hiring", kind: "text", text: (r) => meetText(r.meetings), sort: (r) => (r.meetings.total ? r.meetings.total : null) },
  { key: "lastActiveAt", label: "Last active", group: "Activity", kind: "date", text: (r) => (r.activityHidden ? "Hidden" : r.lastActiveAt ? dateText(r.lastActiveAt) : "Never"), sort: (r) => dateSort(r.lastActiveAt) },
  date("createdAt", "Signed up", "Activity", (r) => r.createdAt),
  num("nudges", "Nudge number", "Activity", (r) => nudgeTotal(r.nudges)),
  date("lastNudgedAt", "Last nudge", "Activity", (r) => r.nudges.last),
  fuStatusCol(), fuNoteCol(), fuAtCol(),
];

export const COLLEGE_COLUMNS: ColumnDef<CollegeRow>[] = [
  { key: "name", label: "College", group: "College", kind: "special", text: (r) => r.name, sort: (r) => r.name.toLowerCase() },
  txt("city", "City", "College", (r) => r.city),
  txt("partner", "Partner", "College", (r) => yes(r.partner)),
  txt("tpoName", "TPO name", "TPO", (r) => r.tpoName),
  txt("tpoEmail", "TPO email", "TPO", (r) => r.tpoEmail),
  txt("tpoPhone", "TPO phone", "TPO", (r) => r.tpoPhone),
  num("tpoCount", "TPO logins", "TPO", (r) => r.tpoCount),
  num("students", "Students joined", "Placement", (r) => r.students),
  { key: "seats", label: "Seats used", group: "Placement", kind: "text", text: (r) => (r.seatsBought ? `${r.seatsUsed} of ${r.seatsBought}` : ""), sort: (r) => (r.seatsBought ? r.seatsUsed / r.seatsBought : null) },
  num("activeDrives", "Active drives", "Placement", (r) => r.activeDrives),
  num("pastDrives", "Past drives", "Placement", (r) => r.pastDrives),
  num("notInterviewed", "Not interviewed", "Placement", (r) => r.notInterviewed),
  num("internshipOffers", "Internship offers", "Placement", (r) => r.internshipOffers),
  num("fullTimeOffers", "Full-time offers", "Placement", (r) => r.fullTimeOffers),
  num("offers", "Offers", "Placement", (r) => r.offers),
  num("placedInternship", "Placed (internship)", "Placement", (r) => r.placedInternship),
  num("placedFullTime", "Placed (full-time)", "Placement", (r) => r.placedFullTime),
  num("placed", "Students placed", "Placement", (r) => r.placed),
  date("lastTpoAt", "Last TPO activity", "Activity", (r) => r.lastTpoAt),
  date("createdAt", "Added", "Activity", (r) => r.createdAt),
  num("nudgesSent", "TPO nudges", "Activity", (r) => r.nudgesSent),
  date("lastNudgeAt", "Last TPO nudge", "Activity", (r) => r.lastNudgeAt),
];

/** Sort by one column; missing values sink to the bottom either way; ties by the first column's text. */
export function sortRows<R>(rows: R[], col: ColumnDef<R>, dir: "asc" | "desc", tie: ColumnDef<R>): R[] {
  const d = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = col.sort(a), y = col.sort(b);
    const t = tie.text(a).localeCompare(tie.text(b));
    if (x === null && y === null) return t;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * d || t;
  });
}

/** The CSV of exactly the shown columns, in order, for the given rows. Formula-safe (master-row csvCell). */
export function rowsCsv<R>(rows: R[], cols: ColumnDef<R>[]): string {
  const head = cols.map((c) => csvCell(c.label)).join(",");
  const body = rows.map((r) => cols.map((c) => csvCell(c.text(r))).join(","));
  return "﻿" + [head, ...body].join("\r\n") + "\r\n";
}

// ── Tabs ─────────────────────────────────────────────────────────────────

export type TabKey = "students" | "employers" | "colleges";
/** The follow-up target of a tab; colleges have none. */
export const TAB_TARGET: Record<TabKey, FollowUpTarget | null> = { students: "student", employers: "employer", colleges: null };

export type View = { id: string; name: string; columns: string[]; filters: Filters; sort: { key: string; dir: "asc" | "desc" } };
const NEWEST = { key: "createdAt", dir: "desc" } as const;

export const VIEWS: Record<TabKey, View[]> = {
  students: [
    { id: "work", name: "Work list", columns: ["name", "college", "stage", "offerType", "offers", "lastSeenAt", "nudges", "lastNudgedAt", "followUp", "followUpNote"], filters: {}, sort: NEWEST },
    { id: "money", name: "Waiting on payment", columns: ["name", "phone", "college", "offers", "lastSeenAt", "followUp", "followUpNote"], filters: { offers: "accepted" }, sort: NEWEST },
    { id: "stuck", name: "Ready, not interviewed", columns: ["name", "phone", "college", "profile", "aiStatus", "lastSeenAt", "nudges", "followUp"], filters: { stage: "profile" }, sort: NEWEST },
    { id: "placement", name: "Offers and meetings", columns: ["name", "college", "aiStatus", "score", "offerType", "offers", "internshipOffers", "fullTimeOffers", "meetings", "hired", "guarantee"], filters: {}, sort: NEWEST },
    { id: "contacts", name: "Contact sheet", columns: ["name", "email", "phone", "college", "city", "accountType"], filters: {}, sort: { key: "name", dir: "asc" } },
    { id: "follow", name: "Follow-ups", columns: ["name", "phone", "followUp", "followUpNote", "followUpAt", "nudges", "lastNudgedAt"], filters: {}, sort: { key: "followUpAt", dir: "desc" } },
  ],
  employers: [
    { id: "work", name: "Work list", columns: ["company", "contact", "projects", "internshipOffers", "fullTimeOffers", "offersWaiting", "unpaid", "lastActiveAt", "nudges", "lastNudgedAt", "followUp", "followUpNote"], filters: {}, sort: NEWEST },
    { id: "money", name: "Waiting on payment", columns: ["company", "contact", "phone", "unpaid", "offersAccepted", "lastActiveAt", "followUp"], filters: { offers: "unpaid" }, sort: NEWEST },
    { id: "idle", name: "Open project, no offers", columns: ["company", "contact", "phone", "projects", "offersSent", "lastActiveAt", "followUp"], filters: { projects: "open-no-offer" }, sort: NEWEST },
    { id: "account", name: "Account standing", columns: ["company", "standing", "pro", "fte", "emailVerified", "viaDrive"], filters: {}, sort: { key: "company", dir: "asc" } },
    { id: "contacts", name: "Contact sheet", columns: ["company", "contact", "email", "phone", "city"], filters: {}, sort: { key: "company", dir: "asc" } },
  ],
  colleges: [
    { id: "work", name: "Work list", columns: ["name", "tpoName", "students", "seats", "activeDrives", "offers", "placed", "lastTpoAt", "nudgesSent", "lastNudgeAt"], filters: {}, sort: NEWEST },
    { id: "placement", name: "Offers and placed", columns: ["name", "students", "internshipOffers", "fullTimeOffers", "offers", "placedInternship", "placedFullTime", "placed"], filters: {}, sort: NEWEST },
    { id: "seats", name: "Seats unused", columns: ["name", "tpoName", "tpoEmail", "seats", "students", "notInterviewed", "lastTpoAt"], filters: { seats: "unused" }, sort: NEWEST },
    { id: "activity", name: "TPO activity", columns: ["name", "tpoName", "tpoEmail", "tpoCount", "lastTpoAt", "nudgesSent", "lastNudgeAt", "activeDrives", "pastDrives"], filters: {}, sort: { key: "lastTpoAt", dir: "desc" } },
  ],
};

