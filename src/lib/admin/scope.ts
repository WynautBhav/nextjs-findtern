import { and, ne, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import { schema } from "@/lib/db";
import { aiStatusCase, type AiStatus } from "@/lib/admin/ai-interview-expiry";
import { INR_PER_USD } from "@/lib/currency";
import { ACTIVE_HIRE_STATUS, HIRED_STATUSES } from "@/lib/hire-status";
import { WON_STATUSES } from "@/lib/proposals";
import { AI_EMPLOYER_ID as TEST_EMPLOYER_ID, AI_INTERVIEW_EMAIL } from "@/lib/ai-employer";

/**
 * Shared filters for admin counts and lists, so every screen agrees.
 */

/** The internal "admin" employer (legacy AI interviews) and the synthetic AI-interview employer. */
export { TEST_EMPLOYER_ID, AI_INTERVIEW_EMAIL };

export function isTestEmployer(e: { id?: string | null; companyEmail?: string | null }): boolean {
  return e.id === TEST_EMPLOYER_ID || (e.companyEmail ?? "").toLowerCase() === AI_INTERVIEW_EMAIL;
}

/** WHERE clause keeping only real companies (expects `employers` in the query). */
export function realEmployers(): SQL {
  return and(
    ne(schema.employers.id, TEST_EMPLOYER_ID),
    sql`lower(coalesce(${schema.employers.companyEmail}, '')) <> ${AI_INTERVIEW_EMAIL}`,
  )!;
}

/** An employer id column that is not one of the test employers (no join needed). */
export function realEmployerId(col: SQLWrapper): SQL {
  return sql`${col} <> ${TEST_EMPLOYER_ID} AND ${col} NOT IN (SELECT ${schema.employers.id} FROM ${schema.employers} WHERE lower(${schema.employers.companyEmail}) = ${AI_INTERVIEW_EMAIL})`;
}

/** Only live postings count as active: published, or the legacy 'active' (an empty status is legacy active). Drafts, review, paused, rejected and closed do not. */
export function activeProject(): SQL {
  return sql`coalesce(nullif(lower(${trimmedStatus()}), ''), 'active') IN ('active', 'published')`;
}

/**
 * projects.status with surrounding whitespace (spaces, tabs, newlines) removed, as JS `trim()` does in lifecycle.ts
 * isOpenProject; plain SQL trim() only strips spaces, so a padded "active " or "Published\n" read differently.
 */
export function trimmedStatus(): SQL {
  return sql`regexp_replace(${schema.projects.status}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
}

/** Open to candidates: an active project not taken down by Findtern (pure twin: projects/lifecycle isOpenProject). Admin counts use this. */
export function openProject(): SQL {
  return sql`(${activeProject()} AND ${schema.projects.takenDownAt} IS NULL)`;
}

export { toInrMinor } from "./money";

/**
 * SQL twin of `isHiredProposal` (lib/hire-status) for a proposals table under alias `t`: status hired or completed, or a
 * hire date. Every admin count of hires uses this, so Companies, the Proposal pipeline, Reports and the Dashboard agree.
 */
export function hiredWhere(t: string): SQL {
  const a = sql.identifier(t);
  return sql`(lower(${a}.status) IN (${sql.join(HIRED_STATUSES.map((s) => sql`${s}`), sql`, `)}) OR ${a}.hired_at IS NOT NULL)`;
}

/** SQL twin of `isActiveHire` (lib/hire-status) for a proposals table under alias `t`: working right now (status hired). */
export function activeHireWhere(t: string): SQL {
  return sql`lower(${sql.identifier(t)}.status) = ${ACTIVE_HIRE_STATUS}`;
}

/**
 * Accepted and waiting on the employer's payment, for the proposals table: status accepted, not hired, and its start day
 * (India time) not begun yet. Past that day the offer is Expired, not waiting (proposal-expiry.ts acceptedUnpaidExpired).
 * SQL twin of the Proposal pipeline's "Accepted · waiting on payment" (proposal-pipeline.ts acceptedPayOf "unpaid"); the
 * sidebar badge and the dashboard's accepted queue count this set. One known gap: an offer past its start day with an employer
 * order open in its 30-minute checkout window stays accepted on the page (the open order freezes expiry) but is left out here.
 */
export function acceptedUnpaidWhere(): SQL {
  const p = schema.proposals;
  const day = sql`left(${p.offerDetails}->>'startDate', 10)`;
  return sql`(${p.status} = 'accepted' AND ${p.hiredAt} IS NULL AND NOT coalesce(${day} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND ${day} <= to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'), false))`;
}

/** The student said yes (lib/proposals proposalOutcome "won"), for a proposals table under alias `t`. */
export function wonWhere(t: string): SQL {
  return sql`lower(${sql.identifier(t)}.status) IN (${sql.join(WON_STATUSES.map((s) => sql`${s}`), sql`, `)})`;
}

/** SQL twin of `toInrMinor` for SUM()s. */
export function inrMinorSql(amount: SQLWrapper, currency: SQLWrapper): SQL<number> {
  return sql<number>`(CASE WHEN upper(coalesce(${currency}, 'INR')) = 'USD' THEN ${amount} * ${INR_PER_USD} ELSE ${amount} END)`;
}

/**
 * Legacy "profile complete" test for an `intern_onboarding` row: a row alone
 * is not enough (a file upload creates one); some real field must be filled.
 * Expects `intern_onboarding` joined (left joins give NULL -> false).
 */
export function meaningfulProfile(): SQL<boolean> {
  const o = schema.internOnboarding;
  const filled = (c: SQLWrapper) => sql`coalesce(trim(${c}), '') <> ''`;
  const nonEmpty = (c: SQLWrapper) => sql`coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(${c}) = 'array' THEN ${c} END), 0) > 0`;
  return sql<boolean>`(${o.id} IS NOT NULL AND (
    ${filled(o.linkedinUrl)} OR ${filled(o.previewSummary)}
    OR ${filled(o.city)} OR ${filled(o.state)} OR ${filled(o.pinCode)}
    OR ${nonEmpty(o.skills)} OR ${nonEmpty(o.locationTypes)} OR ${nonEmpty(o.preferredLocations)} OR ${nonEmpty(o.experienceJson)}
    OR ${o.hasLaptop} IS NOT NULL
    OR coalesce(trim(${o.extraData}->'bankDetails'->>'accountNumber'), '') <> ''
    OR coalesce(trim(${o.extraData}->'bankDetails'->>'upiId'), '') <> ''
  ))`;
}

/**
 * The column is one of these ids, for a set computed outside SQL (the admin's complete-profile set, loadCompleteProfileIds,
 * whose rules are too deep for SQL). An empty set matches nothing.
 */
export function idIn(col: SQLWrapper, ids: ReadonlySet<string>): SQL<boolean> {
  return ids.size ? sql<boolean>`(${col} = ANY(${sql.param([...ids])}::text[]))` : sql<boolean>`false`;
}

/** One column of the intern's latest AI interview row (expects `users`). */
function latestAiInterview(col: SQL): SQL {
  return sql`(
    SELECT ${col} FROM ${schema.interviews} i
    LEFT JOIN ${schema.employers} e ON e.id = i.employer_id
    WHERE i.intern_id = ${schema.users.id}
      AND (i.employer_id = ${TEST_EMPLOYER_ID} OR lower(e.company_email) = ${AI_INTERVIEW_EMAIL})
    ORDER BY i.created_at DESC NULLS LAST LIMIT 1
  )`;
}

/** The chosen slot of the latest AI interview, NULL when none is picked (a proposed slot is not a date). */
export function aiInterviewAt(): SQL<Date | null> {
  return sql<Date | null>`${latestAiInterview(sql`CASE i.selected_slot WHEN 1 THEN i.slot1 WHEN 2 THEN i.slot2 WHEN 3 THEN i.slot3 END`)}`;
}

/**
 * The AI-interview status of an intern from the latest AI interview row (expects `users` and a left-joined
 * `intern_onboarding`): not_applied | applied | scheduled | sent | expired | completed. Same meaning as the AI Interviews
 * page; the mapping and its TS twin live in ai-interview-expiry.ts (aiStatusCase / aiStatusOf).
 * `expiryDays` = getAiLinkExpiryDays() (the `ai_link_expiry_days` setting).
 */
export function aiInterviewStatus(expiryDays: number): SQL<AiStatus> {
  return aiStatusCase(
    {
      id: latestAiInterview(sql`i.id`),
      status: sql`lower(${latestAiInterview(sql`i.status`)})`,
      link: sql`${latestAiInterview(sql`coalesce(btrim(i.meeting_link), '')`)} <> ''`,
      linkAt: latestAiInterview(sql`coalesce(
        (SELECT max(a.created_at) FROM admin_audit_log a WHERE a.action = 'interview.ai_link_added' AND a.meta->>'interviewId' = i.id),
        i.updated_at, i.created_at)`),
      // CASE, not AND: Postgres may evaluate the cast before the type test.
      hasScore: sql`(CASE WHEN jsonb_typeof(${schema.internOnboarding.extraData}->'findternScore') = 'number' THEN (${schema.internOnboarding.extraData}->>'findternScore')::float8 > 0 ELSE false END)`,
    },
    expiryDays,
  );
}

/** Findtern Score (0-10) as a number or NULL (expects `intern_onboarding`). */
export function findternScoreSql(): SQL<number | null> {
  return sql<number | null>`(CASE WHEN jsonb_typeof(${schema.internOnboarding.extraData}->'findternScore') = 'number' THEN LEAST(10, GREATEST(0, (${schema.internOnboarding.extraData}->>'findternScore')::float8)) END)`; // never above 10, even for a legacy row
}
