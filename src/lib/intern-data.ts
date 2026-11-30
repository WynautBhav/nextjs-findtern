import { cache } from "react";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";

import { getDb, hasDb, schema } from "@/lib/db";
import { realEmployers } from "@/lib/admin/scope";
import { INTERN_VISIBLE_STATUSES } from "@/lib/projects/transition";
import { isListingLive } from "@/lib/project-locations";
import {
  HIDDEN_COMPANY,
  activeEngagement,
  buildThread,
  deriveMoney,
  deriveProofs,
  deriveReadiness,
  deriveStage,
  readinessFrom,
  toArray,
  type InterviewRow,
  type PayoutRow,
  type ProofSource,
  type ProposalRow,
  type TimesheetRow,
} from "@/lib/journey";
import { parseOffer } from "@/lib/offer";
import { isHiredProposal } from "@/lib/hire-status";
import { rawScore } from "@/lib/employer-candidates";
import { openOrderProposalIds } from "@/lib/employer-payable";
import { AI_INTERVIEW_EMAIL } from "./ai-employer.ts";

/**
 * One read for every intern screen.
 *
 * Nine of the ten old screens each wrote their own `db.select()` wrapped in a
 * bare `catch {}`, which meant every screen could silently render an empty
 * state on a database failure and nobody would know. This does the work once,
 * in one place, where a failure is visible.
 *
 * `withNames` resolves company names in a second query rather than a join, so
 * the derivation in `journey.ts` stays free of database types and testable on
 * its own.
 */
export type InternData = ReturnType<typeof loadInternData>;

export { HIDDEN_COMPANY };

/** The synthetic employer that owns AI interview rows, and what it is called. */
export { AI_INTERVIEW_EMAIL };
export const AI_INTERVIEW_NAME = "AI Interview";

// cache(): the intern layout and its page both call this; one render shares one read (Next "Fetching data": ORM calls).
export const loadInternData = cache(async (uid: string) => {
  const db = getDb();

  const [proposals, interviews, timesheets, payouts, onboarding, document, employerRows, membership] = await Promise.all([
    db.select().from(schema.proposals).where(eq(schema.proposals.internId, uid)).orderBy(desc(schema.proposals.createdAt)),
    db.select().from(schema.interviews).where(eq(schema.interviews.internId, uid)).orderBy(desc(schema.interviews.createdAt)),
    db.select().from(schema.timesheets).where(eq(schema.timesheets.internId, uid)).orderBy(desc(schema.timesheets.createdAt)),
    db.select().from(schema.internPayouts).where(eq(schema.internPayouts.internId, uid)).orderBy(desc(schema.internPayouts.createdAt)),
    db.select().from(schema.internOnboarding).where(eq(schema.internOnboarding.userId, uid)).orderBy(desc(schema.internOnboarding.createdAt)).limit(1),
    db.select().from(schema.internDocuments).where(eq(schema.internDocuments.userId, uid)).orderBy(desc(schema.internDocuments.createdAt)).limit(1),
    // The employers behind this intern's proposals and interviews, in the same round trip (a sub-select, not a second
    // wave keyed on the rows above): the names below are only read for ids in those two lists, so a superset-free exact set.
    db
      .select({ id: schema.employers.id, companyName: schema.employers.companyName, email: schema.employers.companyEmail })
      .from(schema.employers)
      .where(
        or(
          inArray(schema.employers.id, db.select({ id: schema.proposals.employerId }).from(schema.proposals).where(eq(schema.proposals.internId, uid))),
          inArray(schema.employers.id, db.select({ id: schema.interviews.employerId }).from(schema.interviews).where(eq(schema.interviews.internId, uid))),
        ),
      ),
    db
      .select({ status: schema.collegeMemberships.status, verifiedBy: schema.collegeMemberships.verifiedBy, leftAt: schema.collegeMemberships.leftAt })
      .from(schema.collegeMemberships)
      .where(eq(schema.collegeMemberships.userId, uid))
      .limit(1),
  ]);

  const p = proposals as ProposalRow[];
  const i = interviews as InterviewRow[];
  const t = timesheets as TimesheetRow[];
  const r = payouts as PayoutRow[];

  const employerIds = [...new Set([...p.map((x) => x.employerId), ...i.map((x) => x.employerId)])].filter(Boolean);
  const names: Record<string, string> = {};
  const aiEmployerIds = new Set<string>();
  if (employerIds.length > 0) {
    const rows = employerRows;
    // Non-bypass masking (legacy routes.ts:14169): the company stays hidden
    // until it has hired this intern, or has sent a full-time offer (which
    // only follows a hire). Every intern screen reads names from here.
    const revealed = new Set(
      p
        .filter((x) => isHiredProposal(x) || parseOffer(x.offerDetails, x.currency).fullTime)
        .map((x) => x.employerId),
    );
    for (const row of rows) {
      // The AI interview is Findtern's own, not a company to keep hidden.
      if (row.email === AI_INTERVIEW_EMAIL) {
        aiEmployerIds.add(row.id);
        names[row.id] = AI_INTERVIEW_NAME;
        continue;
      }
      if (!row.companyName) continue;
      names[row.id] = revealed.has(row.id) ? row.companyName : HIDDEN_COMPANY;
    }
  }
  // Legacy AI interviews sit on the employer id "admin" (the shared database
  // has that row, email ai-interview@findtern.ai, created by legacy
  // ensureAiInterviewEmployer); a fresh database may not, so cover it here.
  if (i.some((x) => x.employerId === "admin")) {
    aiEmployerIds.add("admin");
    names.admin = AI_INTERVIEW_NAME;
  }

  // Accepted, unpaid offers whose company has an unpaid payment order open: the company can still pay them, so they are not
  // expired (the company's screen and the admin tracker read the same order rule: employer-payable.ts openOrderProposalIds).
  const awaitingPayment = p.filter((x) => x.status === "accepted" && !x.hiredAt);
  const orderEmployers = [...new Set(awaitingPayment.map((x) => x.employerId))];
  const openOrders = await Promise.all(orderEmployers.map((e) => openOrderProposalIds(db, e)));
  const openOrderIds = new Set(openOrders.flatMap((s) => [...s]));

  const source = { proposals: p, interviews: i, timesheets: t, payouts: r, names, aiEmployerIds, score: currentScore(onboarding[0]?.extraData) };

  return {
    proposals: p,
    interviews: i,
    timesheets: t,
    payouts: r,
    onboarding: onboarding[0] ?? null,
    document: document[0] ?? null,
    /** The college membership, for the guarantee (guarantee.ts guaranteeState: a college code means none). */
    membership: membership[0] ?? null,
    names,
    /** Ids of this intern's accepted offers that have an unpaid payment order open (frozen against expiry). */
    openOrderIds,
    /** Employer ids whose interviews are the AI interview, not a company round. */
    aiEmployerIds,
    stage: deriveStage(p),
    engagement: activeEngagement(p),
    thread: buildThread(source),
    proofs: deriveProofs(source),
    readiness: readinessFrom(
      deriveReadiness(
        onboarding[0] as never,
        document[0] as never,
        p,
      ),
    ),
    money: deriveMoney(r),
  };
});

/** Names of the projects behind this candidate's proposals, resolved once. */
export async function projectNames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0 || !hasDb()) return {};
  try {
    const db = getDb();
    const rows = await db
      .select({ id: schema.projects.id, projectName: schema.projects.projectName })
      .from(schema.projects)
      .where(inArray(schema.projects.id, unique));
    const out: Record<string, string> = {};
    for (const row of rows) out[row.id] = row.projectName;
    return out;
  } catch {
    return {};
  }
}

/** Which of these projects Findtern has taken down; an offer on one can't be accepted. Empty on any failure (the API still refuses). */
export async function takenDownProjectIds(ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0 || !hasDb()) return new Set();
  try {
    const rows = await getDb()
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(and(inArray(schema.projects.id, unique), isNotNull(schema.projects.takenDownAt)));
    return new Set(rows.map((r) => r.id));
  } catch {
    return new Set();
  }
}

/**
 * Open roles with their company, for the opportunities screen.
 *
 * Degrades to an empty list without a database (prerender on hosts with no
 * DATABASE_URL, e.g. Vercel preview builds). The page already renders a
 * "no roles open" state, so an empty list is a complete answer, not an
 * error masquerading as one.
 */
export async function openProjects(limit = 60, opts: { strict?: boolean } = {}) {
  if (!hasDb()) return [];
  try {
    const db = getDb();
    return await db
      .select({
      id: schema.projects.id,
      projectName: schema.projects.projectName,
      scopeOfWork: schema.projects.scopeOfWork,
      description: schema.projects.description,
      skills: schema.projects.skills,
      locationType: schema.projects.locationType,
      fullTimeOffer: schema.projects.fullTimeOffer,
      city: schema.projects.city,
      state: schema.projects.state,
      timezone: schema.projects.timezone,
      createdAt: schema.projects.createdAt,
      employerId: schema.projects.employerId,
      companyName: schema.employers.companyName,
    })
    .from(schema.projects)
    .innerJoin(schema.employers, eq(schema.projects.employerId, schema.employers.id))
    // Discovery rule: live listing (published or legacy active, not taken down) of an active, real employer.
    .where(
      and(
        inArray(schema.projects.status, [...INTERN_VISIBLE_STATUSES]),
        isNull(schema.projects.takenDownAt),
        eq(schema.employers.isActive, true),
        isNull(schema.employers.frozenAt), // on hold: live projects stop showing to candidates
        realEmployers(),
      ),
    )
    .orderBy(desc(schema.projects.createdAt))
    .limit(limit);
  } catch (e) {
    // Signed-in screens pass `strict` so an outage shows the error state
    // instead of "no roles open"; the public list keeps degrading quietly.
    if (opts.strict) throw e;
    return [];
  }
}

/**
 * One role by id. Only a live listing is returned (OA8: paused, closed and
 * taken-down roles 404 publicly). `anyStatus` is for a candidate who already
 * has an offer on the role: they keep reading it after it closes. The caller
 * then checks `isListingLive(role)` itself when there is no offer.
 */
export async function projectById(id: string, opts: { strict?: boolean; anyStatus?: boolean } = {}) {
  if (!hasDb()) return null;
  try {
    const db = getDb();
    const [row] = await db
    .select({
      id: schema.projects.id,
      projectName: schema.projects.projectName,
      scopeOfWork: schema.projects.scopeOfWork,
      description: schema.projects.description,
      skills: schema.projects.skills,
      locationType: schema.projects.locationType,
      fullTimeOffer: schema.projects.fullTimeOffer,
      city: schema.projects.city,
      state: schema.projects.state,
      timezone: schema.projects.timezone,
      createdAt: schema.projects.createdAt,
      employerId: schema.projects.employerId,
      status: schema.projects.status,
      takenDownAt: schema.projects.takenDownAt,
      companyName: schema.employers.companyName,
    })
    .from(schema.projects)
    .innerJoin(schema.employers, eq(schema.projects.employerId, schema.employers.id))
    .where(
      opts.anyStatus
        ? eq(schema.projects.id, id)
        : and(eq(schema.projects.id, id), eq(schema.employers.isActive, true), isNull(schema.employers.frozenAt), realEmployers()),
    )
    .limit(1);
    if (!row) return null;
    return opts.anyStatus || isListingLive(row) ? row : null;
  } catch (e) {
    if (opts.strict) throw e;
    return null;
  }
}

export async function notificationsFor(uid: string, limit = 60) {
  const db = getDb();
  return db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.recipientType, "intern"),
        eq(schema.notifications.recipientId, uid),
      ),
    )
    .orderBy(desc(schema.notifications.createdAt))
    .limit(limit);
}

export { toArray };

/** The current Findtern Score from extra_data, as Home and Profile read it (QA-004). */
export function currentScore(extraData: unknown): ProofSource["score"] {
  const extra = (extraData && typeof extraData === "object" ? extraData : {}) as Record<string, unknown>;
  const overall = rawScore(extra);
  if (overall === null) return null;
  const raw = (extra.ratings && typeof extra.ratings === "object" ? extra.ratings : {}) as Record<string, unknown>;
  const ratings = Object.fromEntries(
    Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])),
  );
  const at = typeof extra.approvedAt === "string" && !Number.isNaN(Date.parse(extra.approvedAt)) ? new Date(extra.approvedAt) : null;
  return { overall, ratings, at };
}
