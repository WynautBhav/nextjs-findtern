import Link from "next/link";

import { DataTable, IdentityCell, parseSort } from "@/components/admin/data-table";
import { StatusBadge, TONE_CLASS } from "@/components/admin/status-badge";
import type { ToolbarFilter } from "@/components/admin/table-toolbar";
import { candidateStageCounts, completionRate, meetingsByCandidate, meetingsByCompany } from "@/lib/admin/meeting-rollup";
import {
  CLOSED_REASON_LABEL,
  CLOSED_REASONS,
  EXPIRED_WHY,
  MEETING_STAGE_LABEL,
  MEETING_STAGES,
  feedbackOrReason,
  isMeetingStage,
  type ClosedReason,
  type MeetingListRow,
  type MeetingStage,
} from "@/lib/admin/meeting-stage";
import { paginate, sortBy } from "@/lib/admin/tracker";
import { toQueryString } from "@/lib/admin/params";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

import { MeetingView } from "./meeting-view";
import { Slots } from "./slots";
import { STAGE_TONE } from "./stage-tone";

/**
 * The Meetings view's By candidate, By company and Expired reasons tabs, the twins of the Proposals view's. Every number
 * is over the rows the Meetings list's own filters leave (listMeetings), so a row's Total is what its link opens.
 */

const PATH = "/admin/proposal-tracker";
type TabProps = { params: Record<string, string>; page: number; perPage: number; filters: ToolbarFilter[] };
const time = (iso: string | null) => (iso ? Date.parse(iso) : null);
/** A link back to the Meetings list with these filters (the tab's own state dropped). */
const listHref = (params: Record<string, string>, extra: Record<string, string>) =>
  `${PATH}${toQueryString({ view: "meetings", q: params.q ?? "", type: params.type ?? "", source: params.source ?? "", company: params.company ?? "", intern: params.intern ?? "", ...extra })}`;

const CHIP =
  "inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11";

function Chips<K extends string>({ label, chips, active, href, testid }: { label: string; chips: { key: K | ""; label: string; n: number; tone?: keyof typeof TONE_CLASS }[]; active: K | ""; href: (k: K | "") => string; testid: string }) {
  return (
    <nav aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      {chips.map((c) => {
        const on = active === c.key;
        return (
          <Link
            key={c.key || "all"}
            href={href(c.key)}
            aria-current={on ? "page" : undefined}
            data-testid={`${testid}-${c.key || "all"}`}
            className={cn(CHIP, on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "bg-[color:var(--admin-panel)] text-foreground hover:bg-[color:var(--admin-panel-2)]")}
          >
            {c.tone ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_CLASS[c.tone].dot)} /> : null}
            {c.label}
            <span className={cn("nums", on ? "opacity-80" : "text-text-subtle")}>{formatNumber(c.n)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

const stageCols = <R extends { stages: Record<MeetingStage, number> }>(only: MeetingStage | "") =>
  (only ? [only] : MEETING_STAGES).map((s) => ({ header: s === "sent" ? "Waiting" : MEETING_STAGE_LABEL[s], align: "right" as const, cell: (r: R) => (r.stages[s] ? <span className="text-foreground">{r.stages[s]}</span> : <span className="text-text-subtle">0</span>) }));

export function MeetingCandidatesTab({ params, page, perPage, filters, rows: base }: TabProps & { rows: MeetingListRow[] }) {
  const all = meetingsByCandidate(base);
  const stage = isMeetingStage(params.stage) ? params.stage : "";
  const counts = candidateStageCounts(all);
  const rows = stage ? all.filter((c) => c.stages[stage] > 0) : all;
  const sort = parseSort(params, ["name", "total", "last"] as const, { key: "total", dir: "desc" });
  const pg = paginate(sortBy(rows, (r) => (sort.key === "name" ? r.candidate.toLowerCase() : sort.key === "last" ? time(r.last) : r.total), sort.dir), page, perPage);
  const chipHref = (k: MeetingStage | "") => `${PATH}${toQueryString({ ...params, stage: k, page: "" })}`;

  return (
    <div className="space-y-3">
      <Chips
        label="Students by meeting stage"
        testid="meeting-candidate-stage"
        active={stage}
        href={chipHref}
        chips={[{ key: "", label: "All", n: all.length }, ...MEETING_STAGES.map((s) => ({ key: s, label: MEETING_STAGE_LABEL[s], n: counts[s], tone: STAGE_TONE[s].tone }))]}
      />
      <DataTable
        basePath={PATH}
        params={params}
        page={pg.page}
        pages={pg.pages}
        total={pg.total}
        perPage={perPage}
        rows={pg.rows}
        rowKey={(r) => r.internId}
        noun="students"
        caption={stage ? `Students with a meeting: ${MEETING_STAGE_LABEL[stage].toLowerCase()}` : "Students with meetings"}
        searchPlaceholder="Search candidate, company, project or drive…"
        filters={filters}
        empty={{ title: "No students match", body: "No student has a meeting with this stage, search and these filters.", action: { href: `${PATH}?view=meetings&tab=candidates`, label: "Clear filters" } }}
        columns={[
          { header: "Candidate", sort: "name", cell: (r) => <IdentityCell name={r.candidate} id={r.internId} href={`/admin/interns/${r.internId}`} size="sm" className="lg:max-w-48" /> },
          {
            header: "Total",
            sort: "total",
            align: "right",
            // The number opens that student's meetings in the list (all of them, as the Total counts).
            cell: (r) => (
              <Link href={listHref(params, { intern: r.internId })} aria-label={`View ${r.total} ${r.total === 1 ? "meeting" : "meetings"} for ${r.candidate}`} className="inline-flex min-h-9 items-center font-medium text-foreground underline underline-offset-4 hover:text-brand-700 touch:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                {r.total}
              </Link>
            ),
          },
          ...stageCols<(typeof rows)[number]>(stage),
          { header: "Companies", cell: (r) => <span className="block max-w-36 truncate" title={r.companies.join(", ")}>{r.companies.join(", ")}</span> },
          { header: "Last meeting", sort: "last", cell: (r) => <span className="nums whitespace-nowrap">{formatDate(r.last)}</span> },
        ]}
      />
    </div>
  );
}

export function MeetingCompaniesTab({ params, page, perPage, filters, rows: base }: TabProps & { rows: MeetingListRow[] }) {
  const all = meetingsByCompany(base);
  const sort = parseSort(params, ["name", "total", "students", "rate", "last"] as const, { key: "total", dir: "desc" });
  const pg = paginate(
    sortBy(all, (r) => (sort.key === "name" ? r.company.toLowerCase() : sort.key === "last" ? time(r.last) : sort.key === "rate" ? completionRate(r.stages) : r[sort.key]), sort.dir),
    page,
    perPage,
  );
  return (
    <DataTable
      basePath={PATH}
      params={params}
      page={pg.page}
      pages={pg.pages}
      total={pg.total}
      perPage={perPage}
      rows={pg.rows}
      rowKey={(r) => r.employerId}
      noun="companies"
      caption="Companies with meetings"
      searchPlaceholder="Search candidate, company, project or drive…"
      filters={filters}
      empty={{ title: "No companies match", body: "No company has a meeting with this search and these filters.", action: { href: `${PATH}?view=meetings&tab=companies`, label: "Clear filters" } }}
      columns={[
        { header: "Company", sort: "name", cell: (r) => <IdentityCell name={r.company} id={r.employerId} href={`/admin/companies/${r.employerId}`} size="sm" className="lg:max-w-40" /> },
        {
          header: "Total",
          sort: "total",
          align: "right",
          cell: (r) => (
            <Link href={listHref(params, { company: r.employerId })} aria-label={`View ${r.total} ${r.total === 1 ? "meeting" : "meetings"} with ${r.company}`} className="inline-flex min-h-9 items-center font-medium text-foreground underline underline-offset-4 hover:text-brand-700 touch:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {r.total}
            </Link>
          ),
        },
        ...stageCols<(typeof all)[number]>(""),
        { header: "Students", sort: "students", align: "right", cell: (r) => r.students },
        {
          header: "Completed rate",
          sort: "rate",
          align: "right",
          cell: (r) => {
            const rate = completionRate(r.stages);
            return rate === null ? <span className="text-text-subtle" title="No meeting has reached its time yet">-</span> : <span title="Completed out of completed and expired">{rate}%</span>;
          },
        },
        { header: "Last meeting", sort: "last", cell: (r) => <span className="nums whitespace-nowrap">{formatDate(r.last)}</span> },
      ]}
    />
  );
}

const REASON_TONE: Record<ClosedReason, "warning" | "neutral"> = { not_accepted: "warning", missed: "warning", not_joined: "warning", not_closed: "warning", withdrawn: "neutral", called_off: "neutral" };

export function MeetingExpiredTab({
  params,
  page,
  perPage,
  filters,
  listed,
  reason,
  reasonCounts,
  closedTotal,
  canEditLink,
  exportButton,
}: TabProps & { exportButton: React.ReactNode; listed: MeetingListRow[]; reason: ClosedReason | ""; reasonCounts: Record<ClosedReason, number>; closedTotal: number; canEditLink: boolean }) {
  const pages = Math.max(1, Math.ceil(listed.length / perPage));
  const current = Math.min(page, pages);
  const rows = listed.slice((current - 1) * perPage, current * perPage);
  const expired = reasonCounts.not_accepted + reasonCounts.missed + reasonCounts.not_joined + reasonCounts.not_closed;
  const chipHref = (k: ClosedReason | "") => `${PATH}${toQueryString({ ...params, reason: k, page: "" })}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-text-subtle" data-testid="meeting-expired-summary">
        <span className="nums font-medium text-foreground">{formatNumber(expired)}</span> expired. Called off by a side, not counted as expired:{" "}
        <span className="nums">{formatNumber(reasonCounts.withdrawn)}</span> by the company, <span className="nums">{formatNumber(reasonCounts.called_off)}</span> by the student.
      </p>
      {exportButton}
      </div>
      <Chips
        label="Why the meeting did not happen"
        testid="meeting-reason"
        active={reason}
        href={chipHref}
        chips={[{ key: "", label: "All reasons", n: closedTotal }, ...CLOSED_REASONS.map((k) => ({ key: k, label: CLOSED_REASON_LABEL[k], n: reasonCounts[k], tone: REASON_TONE[k] }))]}
      />
      <DataTable
        basePath={PATH}
        params={params}
        page={current}
        pages={pages}
        total={listed.length}
        perPage={perPage}
        rows={rows}
        rowKey={(r) => r.id}
        noun="meetings"
        caption={reason ? `Meetings: ${CLOSED_REASON_LABEL[reason].toLowerCase()}` : "Meetings that did not happen"}
        searchPlaceholder="Search candidate, company, project or drive…"
        filters={filters}
        empty={{ title: "No meetings match", body: "No expired or withdrawn meeting fits this reason, search and these filters.", action: { href: `${PATH}?view=meetings&tab=expired`, label: "Clear filters" } }}
        columns={[
          {
            header: "Reason",
            cell: (r) => (
              <div className="min-w-32 max-w-36 whitespace-normal">
                <StatusBadge {...STAGE_TONE[r.stage]} label={MEETING_STAGE_LABEL[r.stage]} />
                <p className="mt-1 text-[0.8125rem] leading-snug text-foreground">{EXPIRED_WHY[r.outcome] ?? CLOSED_REASON_LABEL[r.outcome as ClosedReason] ?? ""}</p>
              </div>
            ),
          },
          { header: "Candidate", sort: "candidate", cell: (r) => <IdentityCell name={r.candidate} id={r.internId} href={`/admin/interns/${r.internId}`} size="sm" className="lg:max-w-36" /> },
          {
            header: "Company and project",
            sort: "company",
            cell: (r) => (
              <IdentityCell name={r.company} id={r.employerId} href={`/admin/companies/${r.employerId}`} sub={r.project ?? (r.kind === "call" ? r.driveTitle : null) ?? undefined} size="sm" className="lg:max-w-40" />
            ),
          },
          { header: "Slots", sort: "scheduled", firstDir: "asc", cell: (r) => <Slots row={r} className="-ml-2" /> },
          {
            header: "Feedback or reason",
            cell: (r) => {
              const text = feedbackOrReason(r);
              return text ? (
                <p className="line-clamp-2 min-w-40 max-w-56 whitespace-normal break-words text-[0.8125rem]" title={text}>
                  {text}
                </p>
              ) : (
                <span className="text-text-subtle">–</span>
              );
            },
          },
          { header: "Created", sort: "created", cell: (r) => <span className="nums whitespace-nowrap text-text-subtle">{formatDate(r.createdAt)}</span> },
          { header: "", label: "", cell: (r) => <MeetingView row={r} canEditLink={canEditLink} /> },
        ]}
      />
    </div>
  );
}
