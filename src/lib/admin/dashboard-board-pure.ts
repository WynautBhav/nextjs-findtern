/**
 * The admin dashboard's numbers (Students | Employers | Colleges), computed from the rows `loadDashboardBoard` returns.
 * Pure, so the server, the client tabs and the tests share one definition: every count is the length of the list it
 * opens.
 */

import { isHiredProposal } from "../hire-status.ts";
import { feedbackTextOf } from "../interview-feedback.ts";
import { effectiveProposalStatus, type ExpiryInput } from "../proposal-expiry.ts";
import { proposalOutcome } from "../proposals.ts";
import type { MeetingStage } from "./meeting-stage.ts";

export type BoardView = "students" | "employers" | "colleges";
export const BOARD_VIEWS: { key: BoardView; label: string }[] = [
  { key: "students", label: "Students" },
  { key: "employers", label: "Employers" },
  { key: "colleges", label: "Colleges" },
];
/** Which detail pages this admin may open (contacts and links follow them). */
export type BoardLinks = { interns: boolean; companies: boolean; colleges: boolean; cgpa: boolean };

export type Track = "tech" | "non_tech";
export type TrackFilter = "all" | Track;
export type Guarantee = "active" | "ended" | "none";
export type OfferReply = "pending" | "accepted" | "rejected" | "expired" | "withdrawn";
/** One stage per meeting (meeting-stage.ts): the dashboard and /admin/meetings count the same rows. */
export type MeetStage = MeetingStage;

export type BoardStudent = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  college: string | null;
  collegeId: string | null;
  year: number | null;
  branch: string | null;
  createdAt: string | null;
  lastSeenAt: string | null;
  activityHidden: boolean;
  online: boolean;
  /** Known after the AI interview: a coding rating means a tech candidate. */
  track: Track | null;
  profilePct: number;
  profileComplete: boolean;
  aiStatus: string;
  /** The activation fee is paid (feePaidSql, the apply route's own gate). */
  feePaid: boolean;
  /** How the fee was settled, by Billing's cohort rule: paid in money, a college promo, any other promo or waiver; null = not settled. */
  feeRoute: "paid" | "college" | "promo" | null;
  cgpaPending: boolean;
  openToWork: boolean;
  /** What the student chose on the profile (intern-account.ts getAccountType); null = never chose (older accounts). */
  accountType: "college" | "individual" | null;
  membership: string | null;
  /** Only for students who took the AI interview; null before. */
  guarantee: Guarantee | null;
  /** Why there is no guarantee (guaranteeReason); null while active or before the AI interview. */
  guaranteeWhy: string | null;
  score: number | null;
};

export type BoardOffer = {
  id: string;
  internId: string;
  employerId: string;
  employer: string;
  track: "internship" | "full_time";
  status: string;
  reply: OfferReply;
  hired: boolean;
  /** A full-time offer made after an internship with the same company (offerDetails.fullTimeOffer.baseProposalId). */
  ppo: boolean;
  roleTitle: string | null;
  createdAt: string | null;
};

export type BoardMeeting = {
  id: string; internId: string; employerId: string; employer: string; stage: MeetStage; startsAt: string | null;
  /** Withdrawn only: who withdrew it and why. Completed only: the employer's written feedback. */
  reason: string | null; feedback: string | null;
};

const BY: Record<string, string> = { employer: "the employer", intern: "the student", admin: "Findtern" };

/** What a meeting's row says beyond its stage (admin only; the feedback is the text the employer wrote, interview-feedback.ts). */
export function meetingDetail(m: { stage: MeetStage; cancelledBy: string | null; cancelReason: string | null; notes: string | null }): { reason: string | null; feedback: string | null } {
  if (m.stage === "withdrawn") {
    const by = m.cancelledBy && BY[m.cancelledBy] ? ` by ${BY[m.cancelledBy]}` : "";
    const why = (m.cancelReason ?? "").trim();
    return { reason: `Withdrawn${by}${why ? `: ${why}` : ", no reason given"}`, feedback: null };
  }
  if (m.stage === "completed") return { reason: null, feedback: feedbackTextOf(m.notes) || "No feedback written" };
  return { reason: null, feedback: null };
}

export type BoardEmployer = {
  id: string;
  company: string;
  contact: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string | null;
  indian: boolean;
  size: string | null;
  onboarded: boolean;
  /** Joined a college drive (past or current) at any time. */
  viaDrive: boolean;
  /** In a drive that is live right now (same rule as the employer's campus lock). */
  inDriveNow: boolean;
  fte: string;
  createdAt: string | null;
};

const TECH_KEY = "coding";

/** A coding rating means the AI interview tested coding: a tech candidate. Scored without one: non-tech. Not scored: unknown. */
export function trackOf(extraData: unknown): Track | null {
  const extra = (extraData && typeof extraData === "object" ? extraData : {}) as Record<string, unknown>;
  const ratings = (extra.ratings && typeof extra.ratings === "object" ? extra.ratings : {}) as Record<string, unknown>;
  if (typeof ratings[TECH_KEY] === "number") return "tech";
  return typeof extra.findternScore === "number" ? "non_tech" : null;
}

/** India by the country field; with no country stored, by the +91 phone code. */
export function isIndianEmployer(country: string | null | undefined, countryCode: string | null | undefined): boolean {
  const c = (country ?? "").trim().toLowerCase();
  if (c) return c === "india" || c === "in" || c === "ind";
  return (countryCode ?? "").trim() === "+91";
}

/**
 * Proposal status → the student's reply. Accepted covers every status after a yes: accepted, processing (the employer's
 * payment is under way), hired and completed (the internship ran its course). Only sent and interview_scheduled wait.
 */
export function offerReply(status: string, hired: boolean): OfferReply {
  if (hired || proposalOutcome(status) === "won") return "accepted";
  if (status === "rejected") return "rejected";
  if (status === "expired") return "expired";
  if (status === "withdrawn") return "withdrawn";
  return "pending"; // sent, interview_scheduled
}

/**
 * The reply as every screen shows it: an offer the clock has expired (unanswered or unpaid past its start day) reads
 * expired even before the sweeper stores it, the same rule as the Proposal pipeline and Reports (effectiveProposalStatus).
 */
export function offerReplyOf(p: ExpiryInput & { status: string }, now: Date = new Date()): OfferReply {
  return offerReply(effectiveProposalStatus(p, now), isHiredProposal(p));
}

/** The company-size choices employers pick from (schema `companySizes`), plus not given. */
export const SIZE_BUCKETS = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1000+"] as const;
export const SIZE_UNKNOWN = "Not given";

const AI_APPLIED = new Set(["applied", "sent", "expired", "completed"]);

export type MetricList = { kind: "students" | "offers" | "meetings" | "employers"; ids: string[] };
const stu = (rows: { id: string }[]): MetricList => ({ kind: "students", ids: rows.map((r) => r.id) });
const off = (rows: { id: string }[]): MetricList => ({ kind: "offers", ids: rows.map((r) => r.id) });
const meet = (rows: { id: string }[]): MetricList => ({ kind: "meetings", ids: rows.map((r) => r.id) });
const emp = (rows: { id: string }[]): MetricList => ({ kind: "employers", ids: rows.map((r) => r.id) });

/**
 * Every Students-tab number. `filter` narrows students to tech or non-tech, and offers and meetings to those students.
 * Hired students are split by where their employer is (India or abroad).
 */
/**
 * The kinds of hire a student has, from their offers: hired at least once as an intern, full-time (not a PPO), or by PPO
 * (a full-time offer built on an internship). ONE rule for the dashboard's Hired branches and Master data's Hired
 * column and filters (bug 30 Nov 2026: the dashboard used only the newest hire, so a student hired both ways vanished).
 */
/** A full-time offer built on an internship with the same company (offerDetails.fullTimeOffer.baseProposalId): the one PPO rule. */
export function isPpoOffer(offerDetails: unknown, fullTime: boolean): boolean {
  const od = offerDetails && typeof offerDetails === "object" ? (offerDetails as Record<string, unknown>) : {};
  const ft = od.fullTimeOffer && typeof od.fullTimeOffer === "object" ? (od.fullTimeOffer as Record<string, unknown>) : {};
  return fullTime && typeof ft.baseProposalId === "string";
}

export function hiredKindsOf(offers: readonly Pick<BoardOffer, "hired" | "track" | "ppo">[]): { internship: boolean; fullTime: boolean; ppo: boolean } {
  const hired = offers.filter((o) => o.hired);
  return {
    internship: hired.some((o) => o.track === "internship"),
    fullTime: hired.some((o) => o.track === "full_time" && !o.ppo),
    ppo: hired.some((o) => o.track === "full_time" && o.ppo),
  };
}

export function studentMetrics(
  data: { students: BoardStudent[]; offers: BoardOffer[]; meetings: BoardMeeting[]; employers: Pick<BoardEmployer, "id" | "indian">[] },
  filter: TrackFilter = "all",
) {
  const students = filter === "all" ? data.students : data.students.filter((s) => s.track === filter);
  const inSet = new Set(students.map((s) => s.id));
  const offers = data.offers.filter((o) => inSet.has(o.internId));
  const meetings = data.meetings.filter((m) => inSet.has(m.internId));
  const indian = new Map(data.employers.map((e) => [e.id, e.indian]));

  const hiredOffer = new Map<string, BoardOffer>();
  for (const o of offers) if (o.hired && !hiredOffer.has(o.internId)) hiredOffer.set(o.internId, o);
  const hired = students.filter((s) => hiredOffer.has(s.id));
  const offersOf = Map.groupBy(offers, (o) => o.internId);
  const kindsOf = new Map(hired.map((s) => [s.id, hiredKindsOf(offersOf.get(s.id) ?? [])]));
  // A student hired both ways is in both branches; hiredBoth says how many, so Internship + Full-time - both = Hired.
  const hiredBy = (t: BoardOffer["track"]) => hired.filter((s) => { const k = kindsOf.get(s.id)!; return t === "internship" ? k.internship : k.fullTime || k.ppo; });
  const withOffer = new Set(offers.map((o) => o.internId));
  const scored = students.filter((s) => s.aiStatus === "completed");
  const placements = offers.filter((o) => o.hired);
  const reply = (t: BoardOffer["track"], r: OfferReply) => off(offers.filter((o) => o.track === t && o.reply === r));
  const acceptedNotHired = (t: BoardOffer["track"]) => off(offers.filter((o) => o.track === t && o.reply === "accepted" && !o.hired));
  const hiredOffers = (t: BoardOffer["track"]) => off(offers.filter((o) => o.track === t && o.reply === "accepted" && o.hired));

  return {
    signedUp: stu(students),
    profileComplete: stu(students.filter((s) => s.profileComplete)),
    aiApplied: stu(students.filter((s) => AI_APPLIED.has(s.aiStatus))),
    aiInterviewed: stu(scored),
    gotOffer: stu(students.filter((s) => withOffer.has(s.id))),
    hired: stu(hired),

    cgpaPending: stu(students.filter((s) => s.cgpaPending)),
    openToWork: stu(students.filter((s) => s.openToWork)),
    hidden: stu(students.filter((s) => !s.openToWork)),
    onlineNow: stu(students.filter((s) => s.online)),
    accountCollege: stu(students.filter((s) => s.accountType === "college")),
    accountIndividual: stu(students.filter((s) => s.accountType === "individual")),
    accountUnset: stu(students.filter((s) => s.accountType === null)),

    // Every hire (a placement, so a student with an internship and then a PPO counts twice): the four parts add up.
    placeAll: off(placements),
    placeInternRunning: off(placements.filter((o) => o.track === "internship" && o.status !== "completed")),
    placeInternCompleted: off(placements.filter((o) => o.track === "internship" && o.status === "completed")),
    placeFullTime: off(placements.filter((o) => o.track === "full_time" && !o.ppo)),
    placePpo: off(placements.filter((o) => o.track === "full_time" && o.ppo)),

    offersAwaiting: off(offers.filter((o) => o.reply === "pending")),
    meetingsAwaiting: meet(meetings.filter((m) => m.stage === "sent")),
    // Meetings: the total splits into completed, upcoming (accepted, not yet held), waiting (meetingsAwaiting: no
    // reply yet), expired (declined counts here, as on the college screens) and withdrawn.
    meetsAll: meet(meetings),
    meetsCompleted: meet(meetings.filter((m) => m.stage === "completed")),
    meetsUpcoming: meet(meetings.filter((m) => m.stage === "accepted")),
    meetsExpired: meet(meetings.filter((m) => m.stage === "expired")),
    meetsWithdrawn: meet(meetings.filter((m) => m.stage === "withdrawn")),
    // Each offer type: its total, split by the student's reply (the six parts add up to the total).
    internshipAll: off(offers.filter((o) => o.track === "internship")),
    // Accepted = said yes, not hired yet; Hired = paid and hired: the Proposal pipeline's and Master data's split (B15).
    internshipAccepted: acceptedNotHired("internship"),
    internshipHired: hiredOffers("internship"),
    internshipRejected: reply("internship", "rejected"),
    internshipExpired: reply("internship", "expired"),
    internshipWithdrawn: reply("internship", "withdrawn"),
    internshipWaiting: reply("internship", "pending"),
    fullTimeAll: off(offers.filter((o) => o.track === "full_time")),
    fullTimeAccepted: acceptedNotHired("full_time"),
    fullTimeHired: hiredOffers("full_time"),
    fullTimeRejected: reply("full_time", "rejected"),
    fullTimeExpired: reply("full_time", "expired"),
    fullTimeWithdrawn: reply("full_time", "withdrawn"),
    fullTimeWaiting: reply("full_time", "pending"),
    offersExpired: off(offers.filter((o) => o.reply === "expired")),
    hiredFullTime: stu(hiredBy("full_time")),
    hiredInternship: stu(hiredBy("internship")),
    hiredBoth: stu(hired.filter((s) => { const k = kindsOf.get(s.id)!; return k.internship && (k.fullTime || k.ppo); })),

    guaranteeActive: stu(scored.filter((s) => s.guarantee === "active")),
    guaranteeEnded: stu(scored.filter((s) => s.guarantee === "ended")),
    guaranteeNone: stu(scored.filter((s) => s.guarantee === "none")),

    workIndia: stu(hired.filter((s) => indian.get(hiredOffer.get(s.id)!.employerId) !== false)),
    workAbroad: stu(hired.filter((s) => indian.get(hiredOffer.get(s.id)!.employerId) === false)),
  };
}

export type StudentMetrics = ReturnType<typeof studentMetrics>;

/** Tech / non-tech / not yet interviewed counts for the filter. */
export function trackCounts(students: Pick<BoardStudent, "track">[]) {
  let tech = 0;
  let nonTech = 0;
  for (const s of students) {
    if (s.track === "tech") tech += 1;
    else if (s.track === "non_tech") nonTech += 1;
  }
  return { all: students.length, tech, non_tech: nonTech, unknown: students.length - tech - nonTech };
}

/** Every Employers-tab number. Offer and hire totals count proposals (one employer can hire many). */
export function employerMetrics(data: { employers: BoardEmployer[]; offers: BoardOffer[] }) {
  const e = data.employers;
  const sizes = [...SIZE_BUCKETS, SIZE_UNKNOWN].map((bucket) => ({
    bucket,
    list: emp(e.filter((x) => (bucket === SIZE_UNKNOWN ? !SIZE_BUCKETS.includes(x.size as (typeof SIZE_BUCKETS)[number]) : x.size === bucket))),
  }));
  const o = data.offers;
  const sentBy = new Set(o.map((x) => x.employerId));
  const hiredBy = (t?: BoardOffer["track"]) => new Set(o.filter((x) => x.hired && (!t || x.track === t)).map((x) => x.employerId));
  const [anyHire, intHire, ftHire] = [hiredBy(), hiredBy("internship"), hiredBy("full_time")];
  return {
    signedUp: emp(e),
    onboarded: emp(e.filter((x) => x.onboarded)),
    viaDrive: emp(e.filter((x) => x.viaDrive)),
    direct: emp(e.filter((x) => !x.viaDrive)),
    indian: emp(e.filter((x) => x.indian)),
    foreign: emp(e.filter((x) => !x.indian)),
    inDriveNow: emp(e.filter((x) => x.inDriveNow)),
    fteApproved: emp(e.filter((x) => x.fte === "approved")),
    fteRequested: emp(e.filter((x) => x.fte === "applied")),
    internshipOffers: off(o.filter((x) => x.track === "internship")),
    fullTimeOffers: off(o.filter((x) => x.track === "full_time")),
    hiredInternship: off(o.filter((x) => x.track === "internship" && x.hired)),
    hiredFullTime: off(o.filter((x) => x.track === "full_time" && x.hired)),
    // The employer journey (Design 07's line): companies, not proposals.
    sentOffer: emp(e.filter((x) => sentBy.has(x.id))),
    madeHire: emp(e.filter((x) => anyHire.has(x.id))),
    hiredOnInternship: emp(e.filter((x) => intHire.has(x.id))),
    hiredOnFullTime: emp(e.filter((x) => ftHire.has(x.id))),
    sizes,
  };
}

export type EmployerMetrics = ReturnType<typeof employerMetrics>;

/** Share as a whole percent, or null when the base is zero (never a made-up 0%). */
export function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

/** Two initials from a name, letters and digits only ("Acme (Test)" → "AT"), or "·" when there are none. */
export function initials(name: string) {
  const parts = name.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "·";
}

/** A stack of one block per item, at most `cap` tall: past the cap, the last block becomes "+N". */
export function stackOf(ids: string[], cap = 10) {
  if (ids.length <= cap) return { shown: ids, more: 0 };
  return { shown: ids.slice(0, cap - 1), more: ids.length - (cap - 1) };
}

export type FunnelStop = { reached: string[]; waiting: string[]; skipped: string[] };

/**
 * The badges under two stops, each a part of that stop's "still at this step" list (path from `funnel`, stops 1 and 2).
 * Profile completed: Not paid yet (an unpaid student cannot apply; the apply route refuses with 402). Applied for AI
 * interview: waiting for a link, link sent, link expired. Those three are every status left there, so they sum to it.
 */
export function stopParts(path: FunnelStop[], students: Pick<BoardStudent, "id" | "aiStatus" | "feePaid">[]) {
  const by = new Map(students.map((s) => [s.id, s]));
  const pick = (ids: string[], f: (s: Pick<BoardStudent, "aiStatus" | "feePaid">) => boolean) => stu(ids.filter((id) => { const s = by.get(id); return s ? f(s) : false; }).map((id) => ({ id })));
  return {
    notPaid: pick(path[1].waiting, (s) => !s.feePaid),
    aiWaiting: pick(path[2].waiting, (s) => s.aiStatus === "applied"),
    aiSent: pick(path[2].waiting, (s) => s.aiStatus === "sent"),
    aiExpired: pick(path[2].waiting, (s) => s.aiStatus === "expired"),
  };
}

/**
 * Milestones as a journey. Each step is the people who did that step; a stop counts everyone who did it or any later
 * step (a student can be AI-interviewed with an unfinished profile), so every stop sits inside the one before and the
 * drop between two stops is exactly the people waiting there. `skipped` is who moved on without doing this step.
 */
export function funnel(steps: string[][]): FunnelStop[] {
  const out: FunnelStop[] = [];
  let later: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const own = new Set(steps[i]);
    const reached = [...steps[i], ...later.filter((id) => !own.has(id))];
    const after = new Set(later);
    out[i] = { reached, waiting: reached.filter((id) => !after.has(id)), skipped: reached.filter((id) => !own.has(id)) };
    later = reached;
  }
  out[steps.length - 1].waiting = [];
  return out;
}

// ---------- The student journey (the dashboard's pipeline) ----------

export type JourneyPart = { key: string; label: string; ids: string[] };
export type JourneyStage = { key: string; label: string; reached: string[]; waiting: string[]; parts: JourneyPart[]; waitingParts: JourneyPart[] };
/** One offer lane. Every student who received an offer of this kind is in exactly one of hired, accepted, awaiting, closed. */
export type JourneyLane = { received: string[]; hired: string[]; acceptedOnly: string[]; awaiting: string[]; closed: string[] };

const SCHEDULED = new Set(["sent", "expired", "completed"]);

/**
 * The pipeline Vaibhav set out (1 Dec 2026): six stages every student walks, then two lanes, internship and full-time,
 * each received → awaiting reply / accepted / declined → hired. The six stages use `funnel`, so each sits inside the one
 * before and "waiting" is exactly who stopped there. Fee: paid in money, a college promo, or any other promo or waiver
 * (Billing's cohort rule); who reached it by a later step with no fee on record is its own part, so the parts add up.
 */
export function journey(students: Pick<BoardStudent, "id" | "profileComplete" | "feePaid" | "feeRoute" | "aiStatus">[], offers: Pick<BoardOffer, "internId" | "track" | "reply" | "hired">[]) {
  const ids = (f: (s: (typeof students)[number]) => boolean) => students.filter(f).map((s) => s.id);
  const path = funnel([
    ids(() => true),
    ids((s) => s.profileComplete),
    ids((s) => s.feePaid),
    ids((s) => AI_APPLIED.has(s.aiStatus)),
    ids((s) => SCHEDULED.has(s.aiStatus)),
    ids((s) => s.aiStatus === "completed"),
  ]);
  const by = new Map(students.map((s) => [s.id, s]));
  const pick = (list: string[], f: (s: (typeof students)[number]) => boolean) => list.filter((id) => { const s = by.get(id); return s ? f(s) : false; });
  const part = (key: string, label: string, list: string[]): JourneyPart => ({ key, label, ids: list });
  const withOffer = new Set(offers.map((o) => o.internId));

  const stages: JourneyStage[] = [
    { key: "signed", label: "Signed up", ...path[0], parts: [], waitingParts: [part("profile", "Profile not complete", path[0].waiting)] },
    { key: "profile", label: "Profile completed", ...path[1], parts: [], waitingParts: [part("unpaid", "Not paid yet", path[1].waiting)] },
    {
      key: "fee", label: "Paid or promo", ...path[2],
      parts: [
        part("paid", "Paid", pick(path[2].reached, (s) => s.feeRoute === "paid")),
        part("college", "College promo", pick(path[2].reached, (s) => s.feeRoute === "college")),
        part("promo", "Other promo", pick(path[2].reached, (s) => s.feeRoute === "promo")),
        part("none", "No fee on record", pick(path[2].reached, (s) => s.feeRoute === null)),
      ].filter((p) => p.ids.length > 0),
      waitingParts: [part("notApplied", "Not applied yet", path[2].waiting)],
    },
    { key: "applied", label: "Applied for AI interview", ...path[3], parts: [], waitingParts: [part("noLink", "Waiting for link", path[3].waiting)] },
    {
      key: "scheduled", label: "Scheduled", ...path[4], parts: [],
      waitingParts: [part("sent", "Link sent, not taken", pick(path[4].waiting, (s) => s.aiStatus === "sent")), part("expired", "Link expired", pick(path[4].waiting, (s) => s.aiStatus !== "sent"))],
    },
    { key: "interviewed", label: "AI interviewed", ...path[5], waiting: path[5].reached.filter((id) => !withOffer.has(id)), parts: [], waitingParts: [] },
  ];
  stages[5].waitingParts = [part("noOffer", "No proposal yet", stages[5].waiting)];

  const lane = (t: BoardOffer["track"]): JourneyLane => {
    const mine = Map.groupBy(offers.filter((o) => o.track === t), (o) => o.internId);
    const out: JourneyLane = { received: [], hired: [], acceptedOnly: [], awaiting: [], closed: [] };
    // Keep the students' order (sign-up order) so lists read the same everywhere.
    for (const s of students) {
      const list = mine.get(s.id);
      if (!list) continue;
      out.received.push(s.id);
      if (list.some((o) => o.hired)) out.hired.push(s.id);
      else if (list.some((o) => o.reply === "accepted")) out.acceptedOnly.push(s.id);
      else if (list.some((o) => o.reply === "pending")) out.awaiting.push(s.id);
      else out.closed.push(s.id);
    }
    return out;
  };
  const internship = lane("internship");
  const fullTime = lane("full_time");
  // Students in both lanes are counted in each, so the lanes add up to more than "got a proposal". The split says by how many.
  const split = (a: string[], b: string[]): LaneSplit => {
    const inA = new Set(a);
    const inB = new Set(b);
    const any = students.filter((s) => inA.has(s.id) || inB.has(s.id)).map((s) => s.id);
    return { any, internshipOnly: any.filter((id) => !inB.has(id)), fullTimeOnly: any.filter((id) => !inA.has(id)), both: any.filter((id) => inA.has(id) && inB.has(id)) };
  };
  return { stages, internship, fullTime, split: split(internship.received, fullTime.received), hiredSplit: split(internship.hired, fullTime.hired) };
}

/** Students across the two lanes: internship only + full-time only + both = any. */
export type LaneSplit = { any: string[]; internshipOnly: string[]; fullTimeOnly: string[]; both: string[] };

export type Journey = ReturnType<typeof journey>;

/** What "still here" means at each stage, as the headline says it. */
const STUCK_TEXT: Record<string, (n: string) => string> = {
  signed: (n) => `${n} haven't finished their profile`,
  profile: (n) => `${n} haven't paid yet`,
  fee: (n) => `${n} paid but haven't applied for the AI interview`,
  applied: (n) => `${n} waiting for an AI interview link`,
  scheduled: (n) => `${n} haven't taken their AI interview`,
  interviewed: (n) => `${n} interviewed, no proposal yet`,
};

/** The stop holding the most students right now (a stage, or a lane's students with no reply yet); null when no one is stuck. */
export function mostStuck(j: Pick<Journey, "stages" | "internship" | "fullTime">): { count: number; text: string } | null {
  const fmtN = (n: number) => n.toLocaleString("en-IN");
  const all = [
    ...j.stages.map((s) => ({ count: s.waiting.length, text: STUCK_TEXT[s.key]?.(fmtN(s.waiting.length)) ?? `${fmtN(s.waiting.length)} at ${s.label}` })),
    { count: j.internship.awaiting.length, text: `${fmtN(j.internship.awaiting.length)} haven't replied to an internship proposal` },
    { count: j.fullTime.awaiting.length, text: `${fmtN(j.fullTime.awaiting.length)} haven't replied to a full-time offer` },
  ].filter((x) => x.count > 0);
  return all.length ? all.reduce((a, b) => (b.count > a.count ? b : a)) : null;
}
