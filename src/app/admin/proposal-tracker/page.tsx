import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { CODE_VERIFIED_BY } from "@/lib/intern-account";
import { Download } from "lucide-react";

import { getDb, schema } from "@/lib/db";
import { flattenParams, parsePageRequest, toQueryString } from "@/lib/admin/params";
import { isTestEmployer } from "@/lib/admin/scope";
import { expiredCounts, expiredProposals, filterExpired, filterInterviews, filterProposals, headlineCount, ineligibleInterns, parseExpiredFilters, parseIstDay, proposalTimezone, withTrueInterviewStatus, withTrueProposalStatus, type TrackerFilters } from "@/lib/admin/tracker";
import { acceptedPayOf, proposalPipelineStatus } from "@/lib/admin/proposal-pipeline";
import { expiryOf } from "@/lib/proposal-expiry";
import { loadExpiredSources } from "@/lib/admin/expired-load";
import { cgpaBlocksPayment, proposalCgpaGate } from "@/lib/cgpa-verification";
import { kickProposalExpiry } from "@/lib/proposal-expiry-kick";
import { parseOffer } from "@/lib/offer";
import { formatNumber } from "@/lib/format";
import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { DateRangeForm } from "@/components/admin/date-range-form";
import { ProposalTrackerView, TRACKER_TABS, type TrackerTab } from "@/components/admin/proposal-tracker-view";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { isAiInterview } from "@/lib/admin/interview-notes";
import { ButtonAnchor } from "@/components/ui/button";
import { MeetingsPipeline } from "@/components/admin/meetings/meetings-pipeline";
import { PipelineToggle, type PipelineSegment } from "@/components/admin/pipeline-toggle";
import { allows, requiredPermissions, type Permission } from "@/lib/admin/permissions";
import { loadQueueCounts } from "@/lib/admin/queue-counts";
import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";

const PROPOSALS_VIEW: Permission[] = ["interns:read"];

/**
 * Pipeline (Proposals | Meetings, one toggle apart; ?view=meetings is the Meetings view, /admin/meetings redirects here).
 * Proposals: every sent proposal in one bucket (KPI cards that filter the records table), plus the by-candidate,
 * by-company and expired-reason views, all filtered by the same URL (date range, exact company, exact candidate,
 * timezone), so the figures and the tables never disagree.
 */

async function load() {
  const db = getDb();
  const [employers, proposals, interviews, onboarding, codeMembers, cgpaRows, expiredSources] = await Promise.all([
    db
      .select({
        id: schema.employers.id,
        companyName: schema.employers.companyName,
        companyEmail: schema.employers.companyEmail,
        city: schema.employers.city,
        country: schema.employers.country,
        isActive: schema.employers.isActive,
      })
      .from(schema.employers)
      .orderBy(desc(schema.employers.createdAt)),
    db
      .select({
        id: schema.proposals.id,
        status: schema.proposals.status,
        flowType: schema.proposals.flowType,
        currency: schema.proposals.currency,
        offerDetails: schema.proposals.offerDetails,
        createdAt: schema.proposals.createdAt,
        updatedAt: schema.proposals.updatedAt,
        hiredAt: schema.proposals.hiredAt,
        interviewId: schema.proposals.interviewId,
        internId: schema.proposals.internId,
        internFirstName: schema.users.firstName,
        internLastName: schema.users.lastName,
        internEmail: schema.users.email,
        internPhone: schema.users.phoneNumber,
        employerId: schema.proposals.employerId,
        companyName: schema.employers.companyName,
        projectId: schema.proposals.projectId,
        projectName: schema.projects.projectName,
        projectTimezone: schema.projects.timezone,
      })
      .from(schema.proposals)
      .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
      .leftJoin(schema.employers, eq(schema.employers.id, schema.proposals.employerId))
      .leftJoin(schema.projects, eq(schema.projects.id, schema.proposals.projectId))
      // Drafts were never sent: not in the pipeline, as on the dashboard.
      .where(ne(schema.proposals.status, "draft"))
      .orderBy(desc(schema.proposals.createdAt)),
    db
      .select({
        id: schema.interviews.id,
        status: schema.interviews.status,
        slot1: schema.interviews.slot1,
        slot2: schema.interviews.slot2,
        slot3: schema.interviews.slot3,
        selectedSlot: schema.interviews.selectedSlot,
        timezone: schema.interviews.timezone,
        meetingLink: schema.interviews.meetingLink,
        notes: schema.interviews.notes,
        createdAt: schema.interviews.createdAt,
        internId: schema.interviews.internId,
        internFirstName: schema.users.firstName,
        internLastName: schema.users.lastName,
        internEmail: schema.users.email,
        employerId: schema.interviews.employerId,
        companyName: schema.employers.companyName,
        companyEmail: schema.employers.companyEmail,
        projectId: schema.interviews.projectId,
        projectName: schema.projects.projectName,
      })
      .from(schema.interviews)
      .leftJoin(schema.users, eq(schema.users.id, schema.interviews.internId))
      .leftJoin(schema.employers, eq(schema.employers.id, schema.interviews.employerId))
      .leftJoin(schema.projects, eq(schema.projects.id, schema.interviews.projectId))
      .orderBy(desc(schema.interviews.createdAt)),
    db
      // Only the keys guaranteeState reads: the stored end, and the open-to-work switch (off more than 30 days in total ends it).
      .select({
        userId: schema.internOnboarding.userId,
        extra: sql<Record<string, unknown>>`jsonb_build_object('guaranteeEndedAt', ${schema.internOnboarding.extraData}->'guaranteeEndedAt', 'guaranteeEndReason', ${schema.internOnboarding.extraData}->'guaranteeEndReason', 'openToWork', ${schema.internOnboarding.extraData}->'openToWork', 'hiddenAt', ${schema.internOnboarding.extraData}->'hiddenAt', 'hiddenByAdmin', ${schema.internOnboarding.extraData}->'hiddenByAdmin', 'hiddenMsBefore', ${schema.internOnboarding.extraData}->'hiddenMsBefore')`,
      })
      .from(schema.internOnboarding)
      .where(sql`${schema.internOnboarding.extraData} ? 'guaranteeEndedAt' or ${schema.internOnboarding.extraData}->>'openToWork' = 'false'`),
    // College-code students have no guarantee (guarantee.ts guaranteeState); only their memberships can change the flag.
    db
      .select({ userId: schema.collegeMemberships.userId, status: schema.collegeMemberships.status, verifiedBy: schema.collegeMemberships.verifiedBy, leftAt: schema.collegeMemberships.leftAt })
      .from(schema.collegeMemberships)
      .where(and(eq(schema.collegeMemberships.status, "verified"), isNull(schema.collegeMemberships.leftAt), inArray(schema.collegeMemberships.verifiedBy, [...CODE_VERIFIED_BY]))),
    // Only the checks that can hold a payment (pending, or corrected and not yet confirmed): the pipeline marks those offers.
    db
      .select({ userId: schema.internOnboarding.userId, cgpa: sql<unknown>`${schema.internOnboarding.extraData}->'cgpaVerification'` })
      .from(schema.internOnboarding)
      .where(sql`${schema.internOnboarding.extraData}->'cgpaVerification'->>'status' in ('pending', 'incorrect')`)
      .orderBy(desc(schema.internOnboarding.createdAt)),
    loadExpiredSources(),
  ]);
  const cgpaByIntern = new Map<string, unknown>();
  for (const r of cgpaRows) if (!cgpaByIntern.has(r.userId)) cgpaByIntern.set(r.userId, { cgpaVerification: r.cgpa }); // latest row wins
  // From every proposal, not the filtered page rows: same inputs as the intern's own offer page.
  const noGuarantee = ineligibleInterns(
    proposals,
    new Map(onboarding.map((o) => [o.userId, o.extra])),
    new Date(),
    new Map(codeMembers.map((m) => [m.userId, m])),
  );
  return { noGuarantee, cgpaByIntern, expiredSources, employers, proposals, interviews: interviews.map(({ companyEmail, ...i }) => ({ ...i, isAi: isAiInterview(i.employerId, companyEmail) })) };
}

type TrackerData = Awaited<ReturnType<typeof load>>;

export default async function AdminProposalTrackerPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  kickProposalExpiry(); // queued after the response; throttled to one sweep per 10 minutes
  const params = flattenParams(await searchParams);
  // Old links: the Hired tab is now the Hired card of the main view; the Interviews tab is the Meetings view.
  if (params.tab === "hired") {
    params.tab = "proposals";
    params.status = "hired";
  }
  if (params.tab === "interviews") redirect("/admin/proposal-tracker?view=meetings");

  // Two views, each behind its own permission: Proposals needs interns:read, Meetings what /admin/meetings needs (the
  // page path itself admits either, see permissions.ts). Without the asked-for view, the other one opens.
  const session = await getSession();
  const canProposals = allows(session?.permissions, PROPOSALS_VIEW);
  const canMeetings = allows(session?.permissions, requiredPermissions("/admin/meetings"));
  // By candidate's "View proposals": the pop-up lists contacts and pay (interns:read), the PDF link has its own rule.
  const canSeeOffers = allows(session?.permissions, requiredPermissions("/api/admin/intern-offers/x"));
  const canPdf = allows(session?.permissions, requiredPermissions("/api/admin/proposals/x/pdf"));
  const view: "proposals" | "meetings" = (params.view === "meetings" && canMeetings) || !canProposals ? "meetings" : "proposals";
  // The same figures as the sidebar's one Pipeline badge (queue-counts.ts).
  const queue = await loadQueueCounts({ payouts: false, candidates: false, pipeline: canProposals, meetings: canMeetings });
  const segments: PipelineSegment[] = [
    ...(canProposals ? [{ key: "proposals" as const, label: "Proposals", href: "/admin/proposal-tracker", count: queue.pipeline, note: "waiting on payment" }] : []),
    // Meetings has no date range, so nothing of the Proposals view's URL is carried over (and back).
    ...(canMeetings ? [{ key: "meetings" as const, label: "Meetings", href: "/admin/proposal-tracker?view=meetings", count: queue.meetingsNoLink, note: "need a meeting link" }] : []),
  ];
  const toggle = <PipelineToggle active={view} segments={segments} />;

  if (view === "meetings") {
    return (
      <div className="space-y-6">
        <AdminPageHeader title="Pipeline" />
        {toggle}
        <MeetingsPipeline params={params} />
      </div>
    );
  }
  const tab: TrackerTab = (TRACKER_TABS as readonly string[]).includes(params.tab ?? "") ? (params.tab as TrackerTab) : "proposals";
  const filters: TrackerFilters = {
    from: parseIstDay(params.from),
    to: parseIstDay(params.to, true),
    company: params.company ?? "",
    intern: params.intern ?? "",
    tz: params.tz ?? "",
  };

  const header = (
    <AdminPageHeader
      title="Pipeline"
      action={
        tab === "expired" || tab === "candidates" || tab === "companies" ? (
          <ButtonAnchor
            href={
              tab === "expired"
                ? `/api/admin/expired${toQueryString({ ...params, type: "proposals", tab: "", page: "", per: "", sort: "", dir: "" })}`
                : `/api/admin/export${toQueryString({ ...params, type: "proposals", tab: "", page: "", per: "" })}`
            }
            variant="outline"
            size="sm"
            className={ADMIN_PILL_SECONDARY}
          >
            <Download className="size-4" aria-hidden />
            {tab === "expired" ? "Export expired" : "Export CSV"}
          </ButtonAnchor>
        ) : undefined
      }
    />
  );

  let data: TrackerData;
  try {
    data = await load();
  } catch (error) {
    console.error("[admin/proposal-tracker]", error);
    return (
      <div className="space-y-6">
        {header}
        <Panel>
          <AdminLoadError what="the proposal pipeline" retryHref="/admin/proposal-tracker" />
        </Panel>
      </div>
    );
  }

  // The internal "admin" and AI-interview employers are not hiring activity.
  const testIds = new Set(data.employers.filter((e) => isTestEmployer(e)).map((e) => e.id));
  testIds.add("admin");
  // Every row carries its TRUE status (the shared proposal and interview rules), so nothing past its time reads Sent or
  // Scheduled before the sweep has run; the stored status rides along as `storedStatus` for the actions.
  const nowDate = new Date();
  const interviewById = new Map(withTrueInterviewStatus(data.interviews, nowDate.getTime()).map((i) => [i.id, i]));
  // The CGPA gate is read off the true status, so an offer that already expired never carries a "verifying" marker. A full-time
  // acceptance is the hire itself and has no CGPA hold (the intern's own offer view skips it the same way).
  const realProposals = withTrueProposalStatus(data.proposals, nowDate, data.expiredSources.openOrderIds)
    .filter((p) => !testIds.has(p.employerId))
    .map((p) => {
      const gate =
        p.status === "accepted" && !p.hiredAt && !parseOffer(p.offerDetails, p.currency).fullTime
          ? proposalCgpaGate({ status: p.status, extraData: data.cgpaByIntern.get(p.internId), offerDetails: p.offerDetails, updatedAt: p.updatedAt }, nowDate)
          : null;
      // One bucket per proposal (proposal-pipeline.ts), from the stored status and the same open-order freeze as the true status.
      const rule = { status: p.storedStatus, hiredAt: p.hiredAt, offerDetails: p.offerDetails, currency: p.currency, updatedAt: p.updatedAt, hasOpenOrder: p.storedStatus === "accepted" && data.expiredSources.openOrderIds.has(p.id) };
      const bucket = proposalPipelineStatus(rule, nowDate) ?? "pending"; // drafts are already left out by the query
      const expiry = p.storedStatus === "withdrawn" ? ("withdrawn" as const) : expiryOf(rule, nowDate).reason;
      const iv = p.interviewId ? interviewById.get(p.interviewId) : undefined;
      return {
        ...p,
        bucket,
        pay: acceptedPayOf(bucket, p.storedStatus),
        expiryReason: bucket === "expired" || bucket === "withdrawn" ? expiry : null,
        interview: iv ? { id: iv.id, status: iv.status, createdAt: iv.createdAt, slot: iv.selectedSlot === 1 ? iv.slot1 : iv.selectedSlot === 2 ? iv.slot2 : iv.selectedSlot === 3 ? iv.slot3 : null, timezone: iv.timezone, meetingLink: iv.meetingLink, isAi: iv.isAi } : null,
        cgpaGate: gate && cgpaBlocksPayment(gate) ? gate : null,
      };
    });
  const realInterviews = [...interviewById.values()].filter((i) => !testIds.has(i.employerId));

  const proposals = filterProposals(realProposals, filters);
  const interviews = filterInterviews(realInterviews, filters);

  // Picker options come from the unfiltered rows, so a pick never hides itself.
  const name = (first: string | null, last: string | null, email: string | null) => `${first ?? ""} ${last ?? ""}`.trim() || email || "Candidate";
  const companyOptions = data.employers
    .filter((e) => !testIds.has(e.id) && (realProposals.some((p) => p.employerId === e.id) || realInterviews.some((i) => i.employerId === e.id)))
    .map((e) => ({ value: e.id, label: e.companyName }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const interns = new Map<string, string>();
  for (const r of [...realProposals, ...realInterviews]) interns.set(r.internId, name(r.internFirstName, r.internLastName, r.internEmail));
  const internOptions = [...interns].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const zones = new Set<string>();
  for (const p of realProposals) {
    const z = proposalTimezone(p);
    if (z) zones.add(z);
  }
  for (const i of realInterviews) zones.add(i.timezone || "Asia/Kolkata");
  const tzOptions = [...zones].sort().map((z) => ({ value: z, label: z }));

  // Expired offers: on this tab the date range is the EXPIRY date (every other tab filters on when the offer was sent).
  const expired = filterExpired(expiredProposals(data.expiredSources.rows, nowDate, data.expiredSources.openOrderIds), { ...parseExpiredFilters(params), reason: "", q: "" });
  const expiredHeadline = headlineCount(expiredCounts(expired));
  const rangeLabel = filters.from || filters.to ? `${params.from ?? "start"} to ${params.to ?? "today"}` : "All time";
  const req = parsePageRequest(params);

  return (
    <div className="space-y-6">
      {header}
      {toggle}

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <DateRangeForm params={params} fromLabel={tab === "expired" ? "Expired from" : "Sent from"} toLabel={tab === "expired" ? "Expired to" : "Sent to"} />
        <p className="nums pb-2 text-sm text-text-subtle">
          <span className="font-medium text-foreground">{tab === "expired" && (filters.from || filters.to) ? `Expired ${rangeLabel}` : rangeLabel}</span>
          {tab === "expired" ? ` · ${formatNumber(expiredHeadline)} expired` : ""}
        </p>
      </div>

      <ProposalTrackerView
        tab={tab}
        params={params}
        page={req.page}
        perPage={req.perPage}
        search={req.search}
        employers={data.employers.filter((e) => !testIds.has(e.id))}
        proposals={proposals}
        interviews={interviews}
        noGuarantee={data.noGuarantee}
        offersAccess={{ canOpen: canSeeOffers, canPdf }}
        expired={expired}
        options={{ companies: companyOptions, interns: internOptions, timezones: tzOptions }}
      />
    </div>
  );
}
