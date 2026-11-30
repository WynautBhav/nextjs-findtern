import { redirect } from "next/navigation";
import { and, eq, isNull, sql } from "drizzle-orm";

import { getSession, loginRedirectFor } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { isNewestOnboarding } from "@/lib/onboarding-newest";
import { getAiLinkExpiryDays } from "@/lib/platform-settings";
import { aiInterviewStatus, findternScoreSql, realEmployerId } from "@/lib/admin/scope";
import type { SessionData } from "@/lib/security/session";
import {
  canCollegeAdminSee,
  checkDriveAccess,
  isStudentEligible,
  type AccessResult,
  type StudentFacts,
} from "./access";

/**
 * Every college-scoped read goes through here. The SQL narrows to one
 * college; the pure checks in ./access re-verify each row, so a query bug
 * cannot widen what a placement officer or drive employer sees.
 */

import { todayIst } from "@/lib/offer";
import { CALL_GRACE_MS, ONLINE_WINDOW_MS } from "./constants";
import { interviewUpcomingSql, offerWaitingSql } from "./count-rules";
import { cgpaSqlText } from "./cgpa-sql";
import { redactUnverified } from "./serialize";
import { rosterRowLeftSql } from "./roster-left";
export { HEARTBEAT_MS, ONLINE_WINDOW_MS } from "./constants";

export type CollegeContext = {
  session: SessionData;
  admin: typeof schema.collegeAdmins.$inferSelect;
  college: typeof schema.colleges.$inferSelect;
};

export async function getCollegeContext(): Promise<CollegeContext | null> {
  const session = await getSession();
  if (!session || session.role !== "college") return null;
  // An admin's read-only "View as college": the session's uid is the college's id. There may be no officer login at all,
  // so `admin` is a placeholder that is never written anywhere (every write refuses an impersonated session).
  if (session.impersonator) return viewAsContext(session);
  const [row] = await getDb()
    .select({ admin: schema.collegeAdmins, college: schema.colleges })
    .from(schema.collegeAdmins)
    .innerJoin(schema.colleges, eq(schema.colleges.id, schema.collegeAdmins.collegeId))
    .where(eq(schema.collegeAdmins.id, session.uid))
    .limit(1);
  if (!row || !row.admin.isActive || !row.college.isActive) return null;
  return { session, ...row };
}

/** The college of a "View as college" session (uid = college id), with a stand-in officer showing the college's first active login. */
async function viewAsContext(session: SessionData): Promise<CollegeContext | null> {
  const db = getDb();
  const [college] = await db.select().from(schema.colleges).where(eq(schema.colleges.id, session.uid)).limit(1);
  if (!college) return null;
  const [officer] = await db
    .select({ name: schema.collegeAdmins.name, email: schema.collegeAdmins.email })
    .from(schema.collegeAdmins)
    .where(and(eq(schema.collegeAdmins.collegeId, college.id), eq(schema.collegeAdmins.isActive, true)))
    .orderBy(schema.collegeAdmins.createdAt)
    .limit(1);
  const admin: CollegeContext["admin"] = {
    id: `view-as:${session.impersonator?.uid ?? ""}`,
    collegeId: college.id,
    name: officer?.name ?? "No login yet",
    email: officer?.email ?? "No login yet",
    password: "",
    isActive: true,
    lastLoginAt: null,
    // Not accepted (null): the terms pop-up is for the real officer. It never shows for a View-as (the layout skips TermsGate,
    // and requireMutation refuses every write before any terms check), so the null is never acted on.
    termsAcceptedVersion: null,
    termsAcceptedAt: null,
    createdAt: college.createdAt,
  };
  return { session, admin, college };
}

/** Page guard for /college. */
export async function requireCollegeContext(): Promise<CollegeContext> {
  const ctx = await getCollegeContext();
  if (!ctx) redirect(await loginRedirectFor("college"));
  return ctx;
}

// ── Students ─────────────────────────────────────────────────────────────

export type CollegeStudent = StudentFacts & {
  firstName: string;
  lastName: string;
  email: string;
  verifiedBy: string | null;
  joinedAt: Date;
  lastSeenAt: Date | null;
  aiStatus: string;
  offersPending: number;
  proposals: number;
  /** Offers that became a hire. */
  hired: number;
  /** Offers sent and hires made in the last 24 hours. */
  offersNew: number;
  hiredNew: number;
  /** Drive calls an employer asked for that the student has not answered, in drives still open. */
  callsPending: number;
  interviewsScheduled: number;
  driveMeetings: number;
  lastActivityAt: Date | null;
  rollNo: string | null;
  /** "+91 98765 43210" as registered. The officer sees it for verified students only (serialize.ts). */
  phone: string | null;
  linkedin: string | null;
  /** The student's own "open to work" switch. Off = employers cannot find them. */
  openToWork: boolean;
  /** When the switch last went back on (recorded from 26 Nov); null when never recorded. */
  openToWorkAt?: Date | null;
};

type Row = Record<string, unknown>;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const date = (v: unknown): Date | null => (v ? new Date(v as string) : null);

/**
 * CGPA out of the legacy academics JSON; a percentage is converted
 * (percentage / 9.5, see cgpa-sql.ts).
 */
function cgpaSql() {
  return sql.raw(cgpaSqlText(`"intern_onboarding"."extra_data"->'academics'`));
}

/**
 * The members of one college with everything the dashboard shows. One query;
 * the per-student counts are correlated subqueries on indexed intern ids.
 */
async function loadMembers(collegeId: string, onlyUserId?: string): Promise<CollegeStudent[]> {
  // Raw rows: node-postgres reads a plain `timestamp` as *local* time, which
  // made "last seen" 5h30 stale on an IST server. Every timestamp below is
  // converted to timestamptz (AT TIME ZONE 'UTC') so it parses as the instant.
  const m = schema.collegeMemberships;
  const u = schema.users;
  const o = schema.internOnboarding;
  // Offers lapse on their IST start day and meetings expire after their slot: the same clocks the other roles read.
  const now = new Date();
  const today = todayIst(now);
  const nowIso = now.toISOString();
  const aiDays = await getAiLinkExpiryDays();
  const res = await getDb().execute(sql`
    SELECT
      ${m.userId} AS user_id, ${m.collegeId} AS college_id, ${m.status} AS status, ${m.verifiedBy} AS verified_by,
      (${m.joinedAt} AT TIME ZONE 'UTC') AS joined_at, (${m.leftAt} AT TIME ZONE 'UTC') AS left_at,
      coalesce(r.year, ${m.year}) AS year,
      coalesce(nullif(r.branch, ''), nullif(${m.branch}, ''), ${o.extraData}->'academics'->>'specialization') AS branch,
      r.roll_no AS roll_no,
      coalesce(nullif(trim(${o.extraData}->'academics'->>'degree'), ''), nullif(trim(${o.extraData}->>'degree'), '')) AS degree,
      ${u.firstName} AS first_name, ${u.lastName} AS last_name, ${u.email} AS email,
      ${u.countryCode} AS country_code, ${u.phoneNumber} AS phone_number,
      nullif(${o.linkedinUrl}, '') AS linkedin,
      coalesce(${o.extraData}->>'openToWork', 'true') <> 'false' AS open_to_work,
      CASE WHEN (${o.extraData}->>'openToWorkAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (${o.extraData}->>'openToWorkAt') END AS open_to_work_at,
      ${cgpaSql()} AS cgpa,
      CASE WHEN (${o.extraData}->'academics'->>'currentSemester') ~ '^[0-9]{1,2}$' THEN (${o.extraData}->'academics'->>'currentSemester')::int END AS semester,
      ${findternScoreSql()} AS score,
      ${aiInterviewStatus(aiDays)} AS ai_status,
      (p.last_seen_at AT TIME ZONE 'UTC') AS last_seen_at,
      -- Same rules as master-data.ts: a draft is no offer; a hire is a hire date or a hired/completed status (a finished internship still placed the student).
      (SELECT count(*) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId} AND pr.status <> 'draft' AND ${realEmployerId(sql`pr.employer_id`)}) AS proposals,
      (SELECT count(*) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId} AND ${offerWaitingSql('pr', today)} AND ${realEmployerId(sql`pr.employer_id`)}) AS offers_pending,
      (SELECT count(*) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId} AND (pr.hired_at IS NOT NULL OR pr.status IN ('hired', 'completed')) AND ${realEmployerId(sql`pr.employer_id`)}) AS hired,
      (SELECT count(*) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId} AND pr.status <> 'draft' AND pr.created_at > (now() AT TIME ZONE 'UTC') - interval '24 hours' AND ${realEmployerId(sql`pr.employer_id`)}) AS offers_new,
      (SELECT count(*) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId} AND pr.hired_at > (now() AT TIME ZONE 'UTC') - interval '24 hours' AND ${realEmployerId(sql`pr.employer_id`)}) AS hired_new,
      (SELECT count(*) FROM ${schema.collegeDriveMeetings} dm JOIN ${schema.collegeDrives} dr ON dr.id = dm.drive_id
        WHERE dm.user_id = ${m.userId} AND dm.status = 'requested' AND dr.ends_at > (now() AT TIME ZONE 'UTC')
          -- Still answerable: a request lapses CALL_GRACE_MS after its start time (meetings.ts effectiveStatus).
          AND dm.starts_at + make_interval(secs => ${CALL_GRACE_MS / 1000}) >= (now() AT TIME ZONE 'UTC')
          AND (dr.revoked_at IS NULL OR dr.revoked_at > (now() AT TIME ZONE 'UTC'))) AS calls_pending,
      (SELECT count(*) FROM ${schema.interviews} iv WHERE iv.intern_id = ${m.userId} AND ${interviewUpcomingSql('iv', nowIso)} AND ${realEmployerId(sql`iv.employer_id`)}) AS interviews_scheduled,
      (SELECT count(*) FROM ${schema.collegeDriveMeetings} dm JOIN ${schema.collegeDrives} dr ON dr.id = dm.drive_id
        WHERE dm.user_id = ${m.userId} AND dr.ends_at > (now() AT TIME ZONE 'UTC')
          AND (dr.revoked_at IS NULL OR dr.revoked_at > (now() AT TIME ZONE 'UTC'))) AS drive_meetings,
      (greatest(p.last_seen_at, ${o.updatedAt},
        (SELECT max(pr.updated_at) FROM ${schema.proposals} pr WHERE pr.intern_id = ${m.userId})) AT TIME ZONE 'UTC') AS last_activity_at
    FROM ${m}
    JOIN ${u} ON ${u.id} = ${m.userId}
    LEFT JOIN ${o} ON ${o.userId} = ${m.userId} AND ${isNewestOnboarding()}
    LEFT JOIN ${schema.collegePresence} p ON p.user_id = ${m.userId}
    LEFT JOIN ${schema.collegeRoster} r ON r.college_id = ${m.collegeId} AND r.email = lower(${u.email})
    WHERE ${m.collegeId} = ${collegeId} AND ${m.leftAt} IS NULL${onlyUserId ? sql` AND ${m.userId} = ${onlyUserId}` : sql``}
    ORDER BY ${u.firstName}, ${u.lastName}
  `);
  return (res.rows as Row[]).map((r) => ({
    userId: String(r.user_id),
    collegeId: String(r.college_id),
    status: r.status === "verified" ? "verified" : "claimed",
    verifiedBy: (r.verified_by as string | null) ?? null,
    joinedAt: new Date(r.joined_at as string),
    leftAt: date(r.left_at),
    year: num(r.year),
    branch: (r.branch as string | null) || null,
    degree: (r.degree as string | null) || null,
    rollNo: (r.roll_no as string | null) ?? null,
    firstName: String(r.first_name ?? ""),
    lastName: String(r.last_name ?? ""),
    email: String(r.email ?? ""),
    phone: r.phone_number ? `${r.country_code ?? ""} ${r.phone_number}`.trim() : null,
    linkedin: typeof r.linkedin === "string" && /^https?:\/\//i.test(r.linkedin) ? r.linkedin : null,
    cgpa: num(r.cgpa),
    semester: num(r.semester),
    score: num(r.score),
    aiStatus: String(r.ai_status ?? "not_applied"),
    lastSeenAt: date(r.last_seen_at),
    proposals: Number(r.proposals ?? 0),
    offersPending: Number(r.offers_pending ?? 0),
    hired: Number(r.hired ?? 0),
    offersNew: Number(r.offers_new ?? 0),
    hiredNew: Number(r.hired_new ?? 0),
    callsPending: Number(r.calls_pending ?? 0),
    interviewsScheduled: Number(r.interviews_scheduled ?? 0),
    driveMeetings: Number(r.drive_meetings ?? 0),
    lastActivityAt: date(r.last_activity_at),
    openToWork: r.open_to_work !== false,
    openToWorkAt: typeof r.open_to_work_at === "string" ? new Date(r.open_to_work_at) : null,
  }));
}

/** Students a placement officer may see: everyone who joined their college. */
export async function studentsForCollegeAdmin(ctx: CollegeContext): Promise<CollegeStudent[]> {
  const rows = await loadMembers(ctx.college.id);
  return rows.filter((s) => canCollegeAdminSee(ctx.session, ctx.college.id, s)).map(redactUnverified);
}

/** One student, or null when outside this officer's scope. */
export async function studentForCollegeAdmin(ctx: CollegeContext, userId: string): Promise<CollegeStudent | null> {
  const rows = await studentsForCollegeAdmin(ctx);
  return rows.find((s) => s.userId === userId) ?? null;
}

export type RosterListRow = {
  email: string;
  name: string;
  rollNo: string | null;
  year: number | null;
  branch: string | null;
  phone: string | null;
  /** joined = a verified student of this college; on_findtern = waiting on the Approvals page for the officer. */
  state: "joined" | "on_findtern" | "not_joined";
};

export type RosterCoverage = {
  rosterSize: number;
  joined: number;
  notJoined: RosterListRow[];
  /** Every row of the list with where the student stands. */
  rows: RosterListRow[];
  /** Picked this college but not on the roster and not domain-verified. */
  claimed: number;
};

/**
 * `acceptable` = emails of students the officer may accept right now (approvals.ts candidates). Only those rows
 * read "on Findtern": saying so for every email with an account would let an officer test any address they type.
 */
export async function rosterCoverage(collegeId: string, acceptable: ReadonlySet<string> = new Set()): Promise<RosterCoverage> {
  const r = schema.collegeRoster;
  const res = await getDb().execute(sql`
    SELECT ${r.email} AS email, ${r.name} AS name, ${r.rollNo} AS roll_no, ${r.year} AS year, ${r.branch} AS branch, ${r.phone} AS phone,
      EXISTS (
        SELECT 1 FROM ${schema.users} u JOIN ${schema.collegeMemberships} m ON m.user_id = u.id
        WHERE lower(u.email) = ${r.email} AND m.college_id = ${collegeId} AND m.left_at IS NULL AND m.status = 'verified'
      ) AS joined
    FROM ${r} WHERE ${r.collegeId} = ${collegeId}
      AND NOT ${rosterRowLeftSql(sql`${r.email}`, collegeId)}
    ORDER BY ${r.name}
  `);
  const rows = res.rows as Row[];
  const [claimed] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.collegeMemberships)
    .where(
      and(
        eq(schema.collegeMemberships.collegeId, collegeId),
        eq(schema.collegeMemberships.status, "claimed"),
        isNull(schema.collegeMemberships.leftAt),
      ),
    );
  const list: RosterListRow[] = rows.map((x) => ({
    email: String(x.email),
    name: String(x.name ?? ""),
    rollNo: (x.roll_no as string | null) ?? null,
    year: num(x.year),
    branch: (x.branch as string | null) ?? null,
    phone: (x.phone as string | null) ?? null,
    state: x.joined ? "joined" : acceptable.has(String(x.email)) ? "on_findtern" : "not_joined",
  }));
  return {
    rosterSize: list.length,
    joined: list.filter((x) => x.state === "joined").length,
    notJoined: list.filter((x) => x.state !== "joined"),
    rows: list,
    claimed: claimed?.n ?? 0,
  };
}

// ── Presence ─────────────────────────────────────────────────────────────

export type PresenceSnapshot = {
  total: number;
  online: number;
  /** Offline, but a phone alert (web push) can reach them. */
  alertable: number;
  offline: { userId: string; name: string; rollNo: string | null; alertable: boolean }[];
  at: string;
};

/** Who is online right now among a set of students (the drive's, or the whole college). */
export async function presenceSnapshot(collegeId: string, userIds?: string[]): Promise<PresenceSnapshot> {
  const m = schema.collegeMemberships;
  const res = await getDb().execute(sql`
    SELECT ${m.userId} AS user_id, u.first_name, u.last_name, r.roll_no,
      (p.last_seen_at > now() at time zone 'utc' - make_interval(secs => ${ONLINE_WINDOW_MS / 1000})) AS online,
      EXISTS (SELECT 1 FROM ${schema.pushSubscriptions} ps WHERE ps.user_id = ${m.userId}) AS alertable
    FROM ${m}
    JOIN ${schema.users} u ON u.id = ${m.userId}
    LEFT JOIN ${schema.collegeRoster} r ON r.college_id = ${m.collegeId} AND r.email = lower(u.email)
    LEFT JOIN ${schema.collegePresence} p ON p.user_id = ${m.userId}
    -- A placement officer sees verified members only (Q27); a student who merely picked the college stays hidden.
    -- A disabled account is not live and a nudge refuses it (nudge.ts), so it is neither counted nor listed as someone to nudge
    -- (the students list keeps it in its Paused bucket).
    WHERE ${m.collegeId} = ${collegeId} AND ${m.leftAt} IS NULL AND ${m.status} = 'verified' AND u.is_active
  `);
  let rows = res.rows as Row[];
  if (userIds) {
    const want = new Set(userIds);
    rows = rows.filter((r) => want.has(String(r.user_id)));
  }
  const offline = rows
    .filter((r) => !r.online)
    .map((r) => ({
      userId: String(r.user_id),
      name: `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim(),
      rollNo: (r.roll_no as string | null) ?? null,
      alertable: Boolean(r.alertable),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    total: rows.length,
    online: rows.length - offline.length,
    alertable: offline.filter((o) => o.alertable).length,
    offline,
    at: new Date().toISOString(),
  };
}

// ── Drives ───────────────────────────────────────────────────────────────

export type Drive = typeof schema.collegeDrives.$inferSelect;

/** Students an employer in this drive may see. */
/** One current member of a college, read exactly as the college's lists read them; null if not a member. */
export async function memberOf(collegeId: string, userId: string): Promise<CollegeStudent | null> {
  return (await loadMembers(collegeId, userId))[0] ?? null;
}

export async function eligibleStudents(drive: Drive): Promise<CollegeStudent[]> {
  const rows = await loadMembers(drive.collegeId);
  return rows.filter((s) => isStudentEligible(s, drive));
}

/** Load a drive for an employer's API call and decide access. */
export async function driveForEmployer(
  driveId: string,
  session: SessionData | null,
): Promise<{ drive: Drive; college: typeof schema.colleges.$inferSelect; joined: boolean; exited: boolean; access: AccessResult } | null> {
  const db = getDb();
  const [row] = await db
    .select({ drive: schema.collegeDrives, college: schema.colleges })
    .from(schema.collegeDrives)
    .innerJoin(schema.colleges, eq(schema.colleges.id, schema.collegeDrives.collegeId))
    .where(eq(schema.collegeDrives.id, driveId))
    .limit(1);
  if (!row) return null;
  let joined = false;
  let exited = false;
  if (session?.role === "employer") {
    const [j] = await db
      .select({ id: schema.collegeDriveEmployers.id, status: schema.collegeDriveEmployers.status })
      .from(schema.collegeDriveEmployers)
      .where(and(eq(schema.collegeDriveEmployers.driveId, driveId), eq(schema.collegeDriveEmployers.employerId, session.uid)))
      .limit(1);
    // A company that left the drive (Exit campus drive) is out for good: no drive tools, no drive pricing.
    exited = j?.status === "exited";
    joined = Boolean(j) && !exited;
  }
  return { ...row, joined, exited, access: checkDriveAccess({ drive: row.drive, session, joined, collegeActive: row.college.isActive }) };
}

/** The drive's own college, for a placement officer's write. Null when not theirs. */
export async function driveForCollegeAdmin(ctx: CollegeContext, driveId: string): Promise<Drive | null> {
  const [drive] = await getDb()
    .select()
    .from(schema.collegeDrives)
    .where(and(eq(schema.collegeDrives.id, driveId), eq(schema.collegeDrives.collegeId, ctx.college.id)))
    .limit(1);
  return drive ?? null;
}

export async function auditCollegeView(
  ctx: { collegeId: string; actorType: "college_admin" | "admin"; actorId: string },
  action: string,
  subjectUserId: string | null,
  meta: Record<string, unknown> = {},
): Promise<void> {
  await getDb().insert(schema.collegeAuditLog).values({
    collegeId: ctx.collegeId,
    actorType: ctx.actorType,
    actorId: ctx.actorId,
    action,
    subjectUserId,
    meta,
  });
}
