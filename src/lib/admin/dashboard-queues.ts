import { and, count, eq, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { isNewestOnboarding } from "@/lib/onboarding-newest";

import { calendarMissing } from "@/lib/calendar-status";
import { dbTimestamp, getDb, schema } from "@/lib/db";
import { getPerHireFeeSetting } from "@/lib/platform-settings";
import { formatMoney, shortDate, shortDateTime } from "@/lib/format";
import { formatPeriodDays } from "@/lib/timesheet-days";
import { acceptedUnpaidWhere, AI_INTERVIEW_EMAIL, inrMinorSql, realEmployerId, TEST_EMPLOYER_ID } from "@/lib/admin/scope";
import { loadNetCollectedLastDays } from "@/lib/admin/receivables-load";
import { NO_MONEY, type Money } from "@/lib/admin/billing/currency";
import { financeHref } from "@/lib/admin/finance/contract";
import { meetingsNoLinkWhere } from "@/lib/admin/meetings-load";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import { renewalRecord, renewalRows } from "@/lib/subscription/renewal";
import type { DashboardQueues, MoneyStuck, QueueGroup, QueueKey, QueueRecord } from "@/lib/admin/dashboard-queues.types";
import {
  ageInDays,
  comparePayouts,
  compareStuck,
  dueDay,
  dueLabel,
  failedGroup,
  fullName,
  isoOrNull,
  joinParts,
  offerAmount,
  offerAmountMinorInr,
  overdueDays,
  QUEUE_ORDER,
  RECORD_CAP,
  topRecords,
  totalOf,
  totalOwed,
  truncate,
  DAY_MS,
} from "@/lib/admin/dashboard-queues-pure";

export * from "@/lib/admin/dashboard-queues-pure";

/**
 * The dashboard's triage queues: the true count, the week's new items and the
 * first few most urgent records of each. The definitions are the old "Needs
 * you today" tasks (and the rail badges in lib/admin/queue-counts); keep all
 * three in step. Each queue runs on its own, so one failing query marks that
 * queue `error` and never takes the page down or reads as zero.
 */

const WEEK_MS = 7 * DAY_MS;

/** The selected slot of an interview, in SQL. */
const SELECTED_SLOT = sql`(CASE ${schema.interviews.selectedSlot} WHEN 1 THEN ${schema.interviews.slot1} WHEN 2 THEN ${schema.interviews.slot2} WHEN 3 THEN ${schema.interviews.slot3} END)`;

/** An AI-interview row (the internal "admin" employer or the AI employer). */
const AI_INTERVIEW = sql`(i.employer_id = ${TEST_EMPLOYER_ID} OR i.employer_id IN (SELECT id FROM ${schema.employers} WHERE lower(company_email) = ${AI_INTERVIEW_EMAIL}))`;

type Meta = Omit<QueueGroup, "count" | "fresh" | "records" | "error">;
type Result = { count: number; fresh: number; records: QueueRecord[] };

const META: Record<QueueKey, Meta> = {
  calendar: {
    key: "calendar",
    label: "Google calendar not connected",
    detail: "Interviews and campus-drive calls get no meeting link until it is, so drive calls are refused.",
    flag: true,
    moreHref: "/admin/settings",
    moreLabel: "Connect",
  },
  payouts: {
    key: "payouts",
    label: "Stipend payouts due",
    detail: "Due now or within 3 days. Pay them, then record the bank reference.",
    moreHref: financeHref("candidates", { view: "payouts", status: "pending" }),
    moreLabel: "Open payouts",
  },
  surplus: {
    key: "surplus",
    label: "Timesheet surplus to roll over or refund",
    detail: "A paid month was approved with fewer hours than the company paid for.",
    moreHref: financeHref("employers", { view: "surplus" }),
    moreLabel: "Decide",
  },
  nolink: {
    key: "nolink",
    label: "Upcoming interviews with no meeting link",
    detail: "Neither side can join until a link is saved.",
    moreHref: "/admin/proposal-tracker?view=meetings&nolink=1",
    moreLabel: "Add links",
  },
  unscored: {
    key: "unscored",
    label: "Candidates who finished the AI interview with no score",
    detail: "Employers can't find them until the Findtern Score is set.",
    moreHref: "/admin/interns?ai=completed&score=none",
    moreLabel: "Score them",
  },
  messages: {
    key: "messages",
    label: "Unread messages",
    detail: "Contact form, in-app feedback and problem reports.",
    moreHref: "/admin/messages",
    moreLabel: "Open inbox",
  },
  accepted: {
    key: "accepted",
    label: "Accepted offers waiting on employer payment",
    detail: "The hire only completes once the employer pays. A nudge usually moves these.",
    moreHref: "/admin/proposal-tracker?status=accepted&pay=unpaid",
    moreLabel: "See offers",
  },
  sheets: {
    key: "sheets",
    label: "Timesheets waiting on employer approval",
    detail: "Interns are not paid until these are approved.",
    moreHref: financeHref("candidates", { view: "payouts" }),
    moreLabel: "Review",
  },
  renewals: {
    key: "renewals",
    label: "Findtern Pro renewals",
    detail: "Ending within 30 days, or ended in the last 30 and not renewed. A reminder email goes out at 30 and 7 days.",
    moreHref: financeHref("employers", { view: "pro" }),
    moreLabel: "Open subscriptions",
  },
};

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Runs one queue; a failure is logged and returned as an `error` group. */
async function settle(key: QueueKey, run: () => Promise<Result>): Promise<QueueGroup> {
  try {
    return { ...META[key], ...(await run()) };
  } catch (error) {
    console.error(`[admin/dashboard] queue "${key}" failed`, error);
    return failedGroup(META[key]);
  }
}

// ------------------------------------------------------------------ payouts

const payoutProposal = alias(schema.proposals, "dq_payout_proposal");
const payoutEmployer = alias(schema.employers, "dq_payout_employer");
const scheduledRaw = sql`coalesce(nullif(${schema.internPayouts.raw}->>'scheduledFor', ''), '0000-01-01')`;
const scheduledShown = sql<string | null>`nullif(coalesce(${schema.internPayouts.raw}->>'scheduledFor', ${schema.internPayouts.raw}->>'scheduled_for'), '')`;

/** Email and phone as the peek shows them under a person's name (admin dashboard only; "Not given" when missing). */
const contactProps = (email: string | null | undefined, countryCode: string | null | undefined, phone: string | null | undefined) => [
  { label: "Email", value: (email ?? "").trim() || "Not given" },
  { label: "Phone", value: phone ? `${countryCode ?? ""} ${phone}`.trim() : "Not given" },
];

type PayoutsResult = Result & { dueToInterns: Money };

async function loadPayouts(now: Date, weekAgo: Date): Promise<PayoutsResult> {
  const db = getDb();
  const soon = new Date(now.getTime() + 3 * DAY_MS).toISOString().slice(0, 10);
  const p = schema.internPayouts;
  // Today's payoutsDue definition (and the rail's): pending, due within 3 days, no bank reference yet.
  const due: SQL = and(eq(p.status, "pending"), ne(p.kind, "payroll"), sql`${scheduledRaw} <= ${soon}`)!;
  const [[agg], rows] = await Promise.all([
    db
      .select({
        value: count(),
        fresh: sql<number>`count(*) filter (where ${p.createdAt} >= ${weekAgo})`,
        inr: sql<number>`coalesce(sum(${p.amountMinor}) filter (where upper(coalesce(${p.currency}, 'INR')) <> 'USD'), 0)::bigint`,
        usd: sql<number>`coalesce(sum(${p.amountMinor}) filter (where upper(coalesce(${p.currency}, 'INR')) = 'USD'), 0)::bigint`,
      })
      .from(p)
      .where(due),
    db
      .select({
        id: p.id,
        internId: p.internId,
        first: schema.users.firstName,
        last: schema.users.lastName,
        email: schema.users.email,
        cc: schema.users.countryCode,
        phone: schema.users.phoneNumber,
        amountMinor: p.amountMinor,
        currency: p.currency,
        inrMinor: inrMinorSql(p.amountMinor, p.currency),
        status: p.status,
        referenceId: p.referenceId,
        raw: p.raw,
        scheduled: scheduledShown,
        company: payoutEmployer.companyName,
      })
      .from(p)
      .leftJoin(schema.users, eq(schema.users.id, p.internId))
      .leftJoin(payoutProposal, sql`${payoutProposal.id} = coalesce(${p.raw}->>'proposalId', ${p.raw}->>'proposal_id')`)
      .leftJoin(payoutEmployer, sql`${payoutEmployer.id} = coalesce(nullif(${p.raw}->>'employerId', ''), ${payoutProposal.employerId})`)
      .where(due)
      // Most overdue first (no date counts as oldest), then the largest.
      .orderBy(scheduledRaw, sql`${inrMinorSql(p.amountMinor, p.currency)} desc`, p.id)
      .limit(RECORD_CAP),
  ]);

  const records = rows
    .map<QueueRecord>((r) => {
      const name = fullName(r.first, r.last);
      const raw = (r.raw ?? {}) as Record<string, unknown>;
      const dueOn = dueLabel(r.scheduled);
      const company = (r.company ?? "").trim();
      const note = typeof raw.opsNote === "string" && raw.opsNote.trim() ? raw.opsNote : null;
      return {
        id: `payouts:${r.id}`,
        queue: "payouts",
        title: name,
        subtitle: joinParts(company, dueOn ? `due ${dueOn}` : "") || "Stipend payout",
        amountMinorInr: Math.round(num(r.inrMinor)),
        amount: { minor: r.amountMinor, currency: r.currency },
        ageDays: overdueDays(r.scheduled, now),
        when: dueOn ? new Date(`${dueDay(r.scheduled)}T00:00:00+05:30`).toISOString() : null,
        href: r.email ? financeHref("candidates", { view: "payouts", status: "pending", q: r.email }) : `/admin/interns/${r.internId}`,
        props: [
          { label: "Due", value: dueOn ?? "No date set" },
          { label: "Amount", value: formatMoney(r.amountMinor, r.currency, { zeroLabel: false }) },
          { label: "Status", value: "Pending" },
          { label: "Candidate", value: name },
          ...contactProps(r.email, r.cc, r.phone),
          { label: "Company", value: company || "Not recorded" },
        ],
        payout: { id: r.id, internId: r.internId, status: r.status, reference: r.referenceId, note },
      };
    })
    .sort(comparePayouts);

  return { count: num(agg?.value), fresh: num(agg?.fresh), records, dueToInterns: { inr: num(agg?.inr), usd: num(agg?.usd) } };
}

// ----------------------------------------------------------------- accepted

/** Only the offer keys the amount and the subtitle need, so no JD text crosses the wire. */
const OFFER_SLIM = sql`jsonb_build_object(
  'totalPrice', ${schema.proposals.offerDetails}->'totalPrice',
  'monthlyAmount', ${schema.proposals.offerDetails}->'monthlyAmount',
  'monthly_amount', ${schema.proposals.offerDetails}->'monthly_amount',
  'perHireCharge', ${schema.proposals.offerDetails}->'perHireCharge',
  'candidateScore', ${schema.proposals.offerDetails}->'candidateScore',
  'duration', ${schema.proposals.offerDetails}->'duration',
  'currency', ${schema.proposals.offerDetails}->'currency',
  'roleTitle', ${schema.proposals.offerDetails}->'roleTitle',
  'fullTimeOffer', ${schema.proposals.offerDetails}->'fullTimeOffer'
)`;

/** A safety cap: accepted-and-unpaid offers are dozens in practice; the sum below is over what is loaded. */
const ACCEPTED_LOAD_CAP = 500;

async function loadAccepted(now: Date): Promise<Result & Pick<MoneyStuck, "owedByEmployers" | "employerOfferCount">> {
  const feeSetting = await getPerHireFeeSetting();
  const pr = schema.proposals;
  const rows = await getDb()
    .select({
      id: pr.id,
      internId: pr.internId,
      first: schema.users.firstName,
      last: schema.users.lastName,
      email: schema.users.email,
      cc: schema.users.countryCode,
      phone: schema.users.phoneNumber,
      company: schema.employers.companyName,
      currency: pr.currency,
      offer: sql<Record<string, unknown>>`${OFFER_SLIM}`,
      acceptedAt: pr.updatedAt,
      total: sql<number>`count(*) over ()`,
    })
    .from(pr)
    .leftJoin(schema.users, eq(schema.users.id, pr.internId))
    .leftJoin(schema.employers, eq(schema.employers.id, pr.employerId))
    // The pipeline's "Accepted · waiting on payment" (and the sidebar badge's): not past its start day, test employers out.
    .where(and(acceptedUnpaidWhere(), realEmployerId(pr.employerId)))
    .orderBy(pr.updatedAt)
    .limit(ACCEPTED_LOAD_CAP);

  const all = rows.map((r) => {
    const name = fullName(r.first, r.last);
    const amount = offerAmount(r.offer, r.currency, feeSetting);
    const amountMinorInr = offerAmountMinorInr(r.offer, r.currency, feeSetting);
    const company = (r.company ?? "").trim();
    const role = typeof r.offer?.roleTitle === "string" ? r.offer.roleTitle.trim() : "";
    const record: QueueRecord = {
      id: `accepted:${r.id}`,
      queue: "accepted",
      title: name,
      subtitle: joinParts(company, role) || "Accepted offer",
      amountMinorInr,
      amount,
      ageDays: ageInDays(r.acceptedAt, now),
      when: isoOrNull(r.acceptedAt),
      href: `/admin/interns/${r.internId}`,
      props: [
        { label: "Offer value", value: amount == null ? "Not priced" : formatMoney(amount.minor, amount.currency, { zeroLabel: false }) },
        { label: "Accepted", value: r.acceptedAt ? shortDate(r.acceptedAt, { day: "numeric", month: "short", year: "numeric" }) : "Not recorded" },
        { label: "Candidate", value: name },
        ...contactProps(r.email, r.cc, r.phone),
        { label: "Company", value: company || "Not recorded" },
        { label: "Role", value: role || "Not recorded" },
      ],
    };
    return record;
  });

  const total = Math.max(num(rows[0]?.total), rows.length);
  return { count: total, fresh: 0, records: topRecords(all, compareStuck), ...totalOwed(all), employerOfferCount: total };
}

// ------------------------------------------------------------------- nolink

async function loadNoLink(weekAgo: Date): Promise<Result> {
  const db = getDb();
  const iv = schema.interviews;
  // The same rows the Pipeline's Meetings view lists with ?nolink=1 (meeting-stage.ts needsMeetingLink).
  const where = meetingsNoLinkWhere();
  const [[agg], rows] = await Promise.all([
    db
      .select({ value: count(), fresh: sql<number>`count(*) filter (where ${iv.createdAt} >= ${weekAgo})` })
      .from(iv)
      .where(where),
    db
      .select({
        id: iv.id,
        first: schema.users.firstName,
        last: schema.users.lastName,
        email: schema.users.email,
        cc: schema.users.countryCode,
        phone: schema.users.phoneNumber,
        company: schema.employers.companyName,
        slot: sql<Date | null>`${SELECTED_SLOT}`,
        timezone: iv.timezone,
      })
      .from(iv)
      .leftJoin(schema.users, eq(schema.users.id, iv.internId))
      .leftJoin(schema.employers, eq(schema.employers.id, iv.employerId))
      .where(where)
      .orderBy(SELECTED_SLOT, iv.id)
      .limit(RECORD_CAP),
  ]);

  const records = rows.map<QueueRecord>((r) => {
    const name = fullName(r.first, r.last);
    const company = (r.company ?? "").trim();
    const slot = r.slot ? dbTimestamp(r.slot) : null;
    const slotText = slot ? shortDateTime(slot, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Not set";
    return {
      id: `nolink:${r.id}`,
      queue: "nolink",
      title: name,
      subtitle: company || "Employer interview",
      amountMinorInr: null,
      ageDays: null,
      when: isoOrNull(slot),
      href: "/admin/proposal-tracker?view=meetings&nolink=1",
      props: [
        { label: "Slot", value: slotText },
        { label: "Company", value: company || "Not recorded" },
        { label: "Candidate", value: name },
        ...contactProps(r.email, r.cc, r.phone),
        { label: "Meeting link", value: "None yet" },
      ],
    };
  });
  return { count: num(agg?.value), fresh: num(agg?.fresh), records };
}

// ----------------------------------------------------------------- unscored

type UnscoredRow = {
  id: string;
  first: string | null;
  last: string | null;
  email: string | null;
  cc: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  institution: string | null;
  finished_at: string | Date | null;
};

async function loadUnscored(now: Date, weekAgo: Date): Promise<Result> {
  const db = getDb();
  // The rail's definition: latest AI interview completed, no numeric Findtern Score.
  const from = sql`
        FROM ${schema.users} u
        LEFT JOIN ${schema.internOnboarding} o ON o.user_id = u.id AND ${isNewestOnboarding("o")}
        JOIN LATERAL (
          SELECT lower(i.status) AS status, i.created_at, i.updated_at FROM ${schema.interviews} i
           WHERE i.intern_id = u.id AND ${AI_INTERVIEW}
           ORDER BY i.created_at DESC NULLS LAST LIMIT 1
        ) latest ON true
       WHERE u.role = 'intern' AND latest.status = 'completed'
         AND coalesce(jsonb_typeof(o.extra_data->'findternScore'), '') <> 'number'`;
  const [aggRes, listRes] = await Promise.all([
    db.execute<{ value: number; fresh: number }>(sql`
      SELECT count(*)::int AS value, count(*) FILTER (WHERE latest.created_at >= ${weekAgo})::int AS fresh ${from}`),
    db.execute<UnscoredRow>(sql`
      SELECT u.id, u.first_name AS first, u.last_name AS last, u.email, u.country_code AS cc, u.phone_number AS phone, o.city, o.state,
             o.extra_data->'academics'->>'institution' AS institution,
             coalesce(latest.updated_at, latest.created_at) AS finished_at
        ${from}
       ORDER BY coalesce(latest.updated_at, latest.created_at) ASC NULLS LAST, u.id
       LIMIT ${RECORD_CAP}`),
  ]);

  const records = listRes.rows.map<QueueRecord>((r) => {
    const name = fullName(r.first, r.last);
    const finished = dbTimestamp(r.finished_at);
    const city = joinParts(r.city, r.state).replace(" · ", ", ");
    const college = (r.institution ?? "").trim();
    return {
      id: `unscored:${r.id}`,
      queue: "unscored",
      title: name,
      subtitle: college || city || "No college or city on the profile",
      amountMinorInr: null,
      ageDays: ageInDays(finished, now),
      when: isoOrNull(finished),
      href: `/admin/interns/${r.id}`,
      props: [
        { label: "AI interview finished", value: finished ? shortDate(finished, { day: "numeric", month: "short", year: "numeric" }) : "Not recorded" },
        { label: "College", value: college || "Not given" },
        { label: "City", value: city || "Not given" },
        ...contactProps(r.email, r.cc, r.phone),
      ],
    };
  });
  return { count: num(aggRes.rows[0]?.value), fresh: num(aggRes.rows[0]?.fresh), records };
}

// ----------------------------------------------------------------- messages

async function loadMessages(now: Date, weekAgo: Date): Promise<Result> {
  const db = getDb();
  const m = schema.contactMessages;
  const where = eq(m.isRead, false);
  const [[agg], rows] = await Promise.all([
    db.select({ value: count(), fresh: sql<number>`count(*) filter (where ${m.createdAt} >= ${weekAgo})` }).from(m).where(where),
    db
      .select({
        id: m.id,
        first: m.firstName,
        last: m.lastName,
        email: m.email,
        cc: m.countryCode,
        phone: m.phone,
        subject: m.subject,
        // Only the start of the body: it is the fallback line, never shown whole.
        message: sql<string>`left(${m.message}, 200)`,
        queryType: m.queryType,
        createdAt: m.createdAt,
      })
      .from(m)
      .where(where)
      .orderBy(m.createdAt, m.id)
      .limit(RECORD_CAP),
  ]);

  const records = rows.map<QueueRecord>((r) => {
    const sender = fullName(r.first, r.last, (r.email ?? "").trim() || "Unknown sender");
    const subject = truncate(r.subject) || truncate(r.message) || "No subject";
    return {
      id: `messages:${r.id}`,
      queue: "messages",
      title: sender,
      subtitle: subject,
      amountMinorInr: null,
      ageDays: ageInDays(r.createdAt, now),
      when: isoOrNull(r.createdAt),
      href: "/admin/messages",
      props: [
        { label: "From", value: sender },
        ...contactProps(r.email, r.cc, r.phone),
        { label: "Type", value: (r.queryType ?? "").trim() || "General" },
        { label: "Received", value: r.createdAt ? shortDate(r.createdAt, { day: "numeric", month: "short", year: "numeric" }) : "Not recorded" },
        { label: "Subject", value: subject },
      ],
    };
  });
  return { count: num(agg?.value), fresh: num(agg?.fresh), records };
}

// ------------------------------------------------------------------- sheets

async function loadSheets(now: Date, weekAgo: Date): Promise<Result> {
  const db = getDb();
  const t = schema.timesheets;
  // Today's definition: every submitted timesheet (no employer filter).
  const where = eq(t.status, "submitted");
  const [[agg], rows] = await Promise.all([
    db.select({ value: count(), fresh: sql<number>`count(*) filter (where ${t.updatedAt} >= ${weekAgo})` }).from(t).where(where),
    db
      .select({
        id: t.id,
        first: schema.users.firstName,
        last: schema.users.lastName,
        email: schema.users.email,
        cc: schema.users.countryCode,
        phone: schema.users.phoneNumber,
        company: schema.employers.companyName,
        periodStart: t.periodStart,
        periodEnd: t.periodEnd,
        submittedAt: t.submittedAt,
        updatedAt: t.updatedAt,
      })
      .from(t)
      .leftJoin(schema.users, eq(schema.users.id, t.internId))
      .leftJoin(schema.employers, eq(schema.employers.id, t.employerId))
      .where(where)
      .orderBy(sql`coalesce(${t.submittedAt}, ${t.updatedAt}) asc nulls last`, t.id)
      .limit(RECORD_CAP),
  ]);

  const records = rows.map<QueueRecord>((r) => {
    const name = fullName(r.first, r.last);
    const company = (r.company ?? "").trim();
    const period = formatPeriodDays(r.periodStart, r.periodEnd);
    const since = r.submittedAt ?? r.updatedAt;
    return {
      id: `sheets:${r.id}`,
      queue: "sheets",
      title: name,
      subtitle: joinParts(company, period),
      amountMinorInr: null,
      ageDays: ageInDays(since, now),
      when: isoOrNull(since),
      href: financeHref("candidates", { view: "payouts" }),
      props: [
        { label: "Period", value: period },
        { label: "Company", value: company || "Not recorded" },
        { label: "Candidate", value: name },
        ...contactProps(r.email, r.cc, r.phone),
        { label: "Submitted", value: since ? shortDate(since, { day: "numeric", month: "short", year: "numeric" }) : "Not recorded" },
      ],
    };
  });
  return { count: num(agg?.value), fresh: num(agg?.fresh), records };
}

// ----------------------------------------------------------------- renewals

/** The Subscriptions page's "Renewals due" tab (lib/subscription/renewal), so the count and the list it opens are one rule. */
async function loadRenewals(now: Date): Promise<Result> {
  const due = renewalRows((await loadSubscriptionRows(now)).rows, now);
  return { count: due.length, fresh: 0, records: due.slice(0, RECORD_CAP).map((d) => renewalRecord(d.row, d.info)) };
}

// ------------------------------------------------------------------ surplus

/** Pending timesheet surpluses (employer_credits, lib/employer-credit.ts): the rows Billing > Employer lists to decide. */
async function loadSurplus(now: Date, weekAgo: Date): Promise<Result> {
  const db = getDb();
  const c = schema.employerCredits;
  const where = eq(c.status, "pending");
  const [[agg], rows] = await Promise.all([
    db.select({ value: count(), fresh: sql<number>`count(*) filter (where ${c.createdAt} >= ${weekAgo})` }).from(c).where(where),
    db
      .select({ id: c.id, company: schema.employers.companyName, contact: schema.employers.name, email: schema.employers.companyEmail, cc: schema.employers.countryCode, phone: schema.employers.phoneNumber, monthIndex: c.monthIndex, monthStart: c.monthStart, hoursPaid: c.hoursPaid, hoursWorked: c.hoursWorked, amountMinor: c.amountMinor, currency: c.currency, createdAt: c.createdAt })
      .from(c)
      .leftJoin(schema.employers, eq(schema.employers.id, c.employerId))
      .where(where)
      .orderBy(c.createdAt, c.id)
      .limit(RECORD_CAP),
  ]);
  const records = rows.map<QueueRecord>((r) => {
    const company = (r.company ?? "").trim() || "Company";
    const amount = formatMoney(r.amountMinor, r.currency, { zeroLabel: false });
    return {
      id: `surplus:${r.id}`,
      queue: "surplus",
      title: company,
      subtitle: joinParts(`Month ${r.monthIndex}`, amount),
      // INR only: a dollar surplus is never converted into a rupee figure (owner: no blended totals).
      amountMinorInr: r.currency === "INR" ? r.amountMinor : null,
      ageDays: ageInDays(r.createdAt, now),
      when: isoOrNull(r.createdAt),
      href: financeHref("employers", { view: "surplus" }),
      props: [
        { label: "Company", value: company },
        ...(r.contact ? [{ label: "Contact", value: r.contact }] : []),
        ...contactProps(r.email, r.cc, r.phone),
        { label: "Month", value: `Month ${r.monthIndex}${r.monthStart ? ` (from ${r.monthStart})` : ""}` },
        { label: "Hours paid / approved", value: `${Number(r.hoursPaid)} / ${Number(r.hoursWorked)}` },
        { label: "Surplus", value: amount },
      ],
    };
  });
  return { count: num(agg?.value), fresh: num(agg?.fresh), records };
}

// ----------------------------------------------------------------- calendar

async function loadCalendar(): Promise<Result> {
  return { count: (await calendarMissing()) ? 1 : 0, fresh: 0, records: [] };
}

// --------------------------------------------------------------------- main

/** The eight triage queues, in the rail's order, with the money that is stuck. */
export async function loadDashboardQueues(now: Date = new Date()): Promise<DashboardQueues> {
  const weekAgo = new Date(now.getTime() - WEEK_MS);

  let payoutMoney: Pick<MoneyStuck, "dueToInterns" | "payoutCount"> = { dueToInterns: NO_MONEY, payoutCount: 0 };
  let acceptedMoney: Pick<MoneyStuck, "owedByEmployers" | "employerOfferCount"> = { owedByEmployers: NO_MONEY, employerOfferCount: 0 };

  const [calendar, payouts, surplus, nolink, unscored, messages, accepted, sheets, renewals, collected] = await Promise.all([
    settle("calendar", loadCalendar),
    settle("payouts", async () => {
      const r = await loadPayouts(now, weekAgo);
      payoutMoney = { dueToInterns: r.dueToInterns, payoutCount: r.count };
      return r;
    }),
    settle("surplus", () => loadSurplus(now, weekAgo)),
    settle("nolink", () => loadNoLink(weekAgo)),
    settle("unscored", () => loadUnscored(now, weekAgo)),
    settle("messages", () => loadMessages(now, weekAgo)),
    settle("accepted", async () => {
      const r = await loadAccepted(now);
      acceptedMoney = { owedByEmployers: r.owedByEmployers, employerOfferCount: r.employerOfferCount };
      return r;
    }),
    settle("sheets", () => loadSheets(now, weekAgo)),
    settle("renewals", () => loadRenewals(now)),
    // The one money layer; the week is the last 7 India days, as on Transactions. MoneyStuck has no error flag, so a failure is logged and reads 0.
    // Net of refunds (money back in the same week), with both parts kept so the tile can label them.
    loadNetCollectedLastDays(7, now).catch((error) => {
      console.error("[admin/dashboard] collected failed", error);
      return { gross: NO_MONEY, refunded: NO_MONEY, net: NO_MONEY };
    }),
  ]);

  const byKey: Record<QueueKey, QueueGroup> = { calendar, payouts, surplus, nolink, unscored, messages, accepted, sheets, renewals };
  const groups = QUEUE_ORDER.map((k) => byKey[k]);
  return {
    groups,
    money: { ...acceptedMoney, ...payoutMoney, collectedWeek: collected.net, collectedGrossWeek: collected.gross, refundedWeek: collected.refunded },
    ...totalOf(groups),
  };
}
