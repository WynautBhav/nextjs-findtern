import Link from "next/link";

import { isHiredProposal } from "@/lib/hire-status";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { DataTable, IdentityCell, parseSort } from "@/components/admin/data-table";
import { ProposalRecords, type PipelineItem } from "@/components/admin/proposal-pipeline-records";
import { StatusBadge } from "@/components/admin/status-badge";
import type { ToolbarFilter } from "@/components/admin/table-toolbar";
import { toQueryString } from "@/lib/admin/params";
import { daysSince } from "@/lib/admin/ai-interview-expiry";
import { NO_WITHDRAW_REASON } from "@/lib/proposal-withdrawal";
import { candidateBucketCounts, candidateRollup } from "@/lib/admin/candidate-rollup";
import { PIPELINE_BUCKETS, PIPELINE_LABEL, parsePipelineStatus, type PipelineBucket } from "@/lib/admin/proposal-pipeline";
import { BUCKET_TONE } from "@/lib/admin/proposal-drawer-data";
import { TONE_CLASS } from "@/components/admin/status-badge";
import { CandidateOffersButton } from "@/app/admin/projects/project-offers-dialog";
import { EXPIRED_REASONS, HEADLINE_REASONS, expiredCounts, filterExpired, headlineCount, matchesSearch, offerFacts, paginate, sortBy, type ExpiredRow } from "@/lib/admin/tracker";
import { EXPIRY_LABEL, type ExpiryReason } from "@/lib/proposal-expiry";
import { formatDate, formatIstStamp, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/button";
import { acceptanceRate, proposalOutcome } from "@/lib/proposals";

/**
 * The proposal pipeline's views. Server-rendered from rows the page has already filtered by date, company, candidate and
 * timezone; each view applies its own search, filters, sort and page, all from the URL. The main view is the records
 * table under the KPI cards (proposal-pipeline-records.tsx).
 */

export const TRACKER_TABS = ["proposals", "candidates", "companies", "expired"] as const;
export type TrackerTab = (typeof TRACKER_TABS)[number];

type ProposalItem = PipelineItem;

type InterviewItem = { employerId: string };

type EmployerItem = { id: string; companyName: string; companyEmail: string; city: string | null; country: string | null; isActive: boolean };
type Option = { value: string; label: string };

const BASE = "/admin/proposal-tracker";

const nameOf = (r: { internFirstName: string | null; internLastName: string | null; internEmail: string | null }) =>
  `${r.internFirstName ?? ""} ${r.internLastName ?? ""}`.trim() || r.internEmail || "Candidate";
const time = (d: Date | null) => (d ? d.getTime() : null);

export function ProposalTrackerView({
  tab,
  params,
  page,
  perPage,
  search,
  employers,
  proposals,
  interviews,
  noGuarantee,
  offersAccess,
  expired,
  options,
}: {
  tab: TrackerTab;
  params: Record<string, string>;
  page: number;
  perPage: number;
  search: string;
  employers: EmployerItem[];
  proposals: ProposalItem[];
  interviews: InterviewItem[];
  /** Intern id → why there is no guarantee (same function as the intern's offer page). */
  noGuarantee: Map<string, string>;
  /** By candidate's View proposals pop-up: hidden without interns:read; the PDF link has its own permission. */
  offersAccess: { canOpen: boolean; canPdf: boolean };
  /** Expired offers after the date range (by expiry) and the company / candidate / timezone pickers; the tab applies reason, search, sort and page. */
  expired: ExpiredRow[];
  options: { companies: Option[]; interns: Option[]; timezones: Option[] };
}) {
  const candidateIds = new Set(proposals.map((p) => p.internId));
  const activeCompanies = employers.filter((e) => proposals.some((p) => p.employerId === e.id) || interviews.some((i) => i.employerId === e.id));

  const tabs: { key: TrackerTab; label: string; count: number }[] = [
    { key: "proposals", label: "Proposals", count: proposals.length },
    { key: "candidates", label: "By candidate", count: candidateIds.size },
    { key: "companies", label: "By company", count: activeCompanies.length },
    // Headline = the three offers that lapsed on their own; closures by a person are chips inside the tab.
    { key: "expired", label: "Expired reasons", count: headlineCount(expiredCounts(expired)) },
  ];

  // Shared pickers (ADP-12): exact company, exact candidate, timezone.
  const pickers: ToolbarFilter[] = [
    { key: "company", label: "Company", allLabel: "All companies", options: options.companies },
    { key: "intern", label: "Candidate", allLabel: "All candidates", options: options.interns },
    { key: "tz", label: "Timezone", allLabel: "All timezones", options: options.timezones },
  ];
  // Tab changes keep the pickers and dates, and drop the per-tab state.
  const keep = { from: params.from ?? "", to: params.to ?? "", company: params.company ?? "", intern: params.intern ?? "", tz: params.tz ?? "" };

  return (
    <div className="space-y-4">
      <AdminTabs
        label="Proposal views"
        items={tabs.map((t) => ({ ...t, href: `${BASE}${toQueryString({ ...keep, tab: t.key === "proposals" ? "" : t.key })}` }))}
        active={tab}
      />

      {tab === "proposals" ? <ProposalRecords {...{ params, page, perPage, search, pickers }} rows={proposals} /> : null}
      {tab === "companies" ? <CompaniesTab {...{ params, page, perPage, search, pickers, proposals, interviews }} employers={activeCompanies} /> : null}
      {tab === "candidates" ? <CandidatesTab {...{ params, page, perPage, search, pickers, proposals, noGuarantee, offersAccess }} /> : null}
      {tab === "expired" ? <ExpiredTab {...{ params, page, perPage, search, pickers }} rows={expired} /> : null}
    </div>
  );
}

type TabProps = { params: Record<string, string>; page: number; perPage: number; search: string; pickers: ToolbarFilter[] };

const filteredEmpty = (params: Record<string, string>, tab: TrackerTab) => ({
  title: "Nothing matches",
  body: "No row matches this search and these filters. Clear them to see everything in this tab.",
  action: { href: `${BASE}?tab=${tab}`, label: "Clear filters" },
});

function CompaniesTab({
  params,
  page,
  perPage,
  search,
  pickers,
  employers,
  proposals,
  interviews,
}: TabProps & { employers: EmployerItem[]; proposals: ProposalItem[]; interviews: InterviewItem[] }) {
  const rows = employers
    .filter((e) => matchesSearch([e.companyName, e.companyEmail, e.city, e.country], search))
    .map((e) => {
      const mine = proposals.filter((p) => p.employerId === e.id);
      const won = mine.filter((p) => proposalOutcome(p.status) === "won").length;
      const lost = mine.filter((p) => proposalOutcome(p.status) === "lost").length;
      return {
        ...e,
        proposals: mine.length,
        interviews: interviews.filter((i) => i.employerId === e.id).length,
        hired: mine.filter((p) => isHiredProposal(p)).length,
        won,
        lost,
        rate: acceptanceRate(won, lost),
      };
    });
  const sort = parseSort(params, ["name", "proposals", "interviews", "hired", "rate"] as const, { key: "proposals", dir: "desc" });
  const sorted = sortBy(rows, (r) => (sort.key === "name" ? r.companyName.toLowerCase() : r[sort.key]), sort.dir);
  const pg = paginate(sorted, page, perPage);
  const q = (company: string) => `${BASE}${toQueryString({ from: params.from ?? "", to: params.to ?? "", company })}`;

  return (
    <DataTable
      basePath={BASE}
      params={params}
      page={pg.page}
      pages={pg.pages}
      total={pg.total}
      perPage={perPage}
      rows={pg.rows}
      noun="companies"
      caption="Companies in the pipeline"
      searchPlaceholder="Search company, email, city…"
      filters={pickers.filter((f) => f.key !== "intern")}
      empty={search || params.company || params.tz ? filteredEmpty(params, "companies") : { title: "No hiring activity", body: "Companies appear here once they send a proposal or ask for an interview." }}
      columns={[
        {
          header: "Company",
          sort: "name",
          cell: (r) => (
            <Link href={`/admin/companies/${r.id}`} className="group block min-w-0 max-w-64">
              <p className="truncate font-medium text-foreground group-hover:underline">{r.companyName}</p>
              <p className="truncate text-xs text-text-subtle">{[r.city, r.country].filter(Boolean).join(", ") || r.companyEmail}</p>
            </Link>
          ),
        },
        {
          header: "Proposals",
          sort: "proposals",
          align: "right",
          cell: (r) => (
            <Link href={q(r.id)} className="font-medium hover:underline">
              {r.proposals}
            </Link>
          ),
        },
        {
          header: "Interviews",
          sort: "interviews",
          align: "right",
          // Meetings live in the Pipeline's Meetings view; the count stays for the company's picture.
          cell: (r) => r.interviews,
        },
        { header: "Accepted or hired", align: "right", cell: (r) => r.won },
        { header: "Hired", sort: "hired", align: "right", cell: (r) => r.hired },
        { header: "Declined", align: "right", cell: (r) => r.lost },
        { header: "Acceptance", sort: "rate", align: "right", cell: (r) => (r.rate === null ? <span className="text-text-subtle">-</span> : `${r.rate}%`) },
        { header: "Account", cell: (r) => <StatusBadge value={r.isActive ? "active" : "inactive"} /> },
      ]}
    />
  );
}

function CandidatesTab({
  params,
  page,
  perPage,
  search,
  pickers: basePickers,
  proposals,
  noGuarantee,
  offersAccess,
}: TabProps & { proposals: ProposalItem[]; noGuarantee: Map<string, string>; offersAccess: { canOpen: boolean; canPdf: boolean } }) {
  const pickers: ToolbarFilter[] = [
    ...basePickers,
    { key: "guarantee", label: "Guarantee", allLabel: "Any guarantee", options: [{ value: "ended", label: "Not eligible" }] },
  ];
  // Search and guarantee first, then the status chip: each chip's number is the candidates it shows.
  const searched = candidateRollup(proposals).filter((c) => matchesSearch([c.name, c.email, c.phone, ...c.companies], search) && (params.guarantee !== "ended" || noGuarantee.has(c.internId)));
  const outcome = parsePipelineStatus(params.outcome);
  const counts = candidateBucketCounts(searched);
  const rows = outcome ? searched.filter((c) => c.buckets[outcome] > 0) : searched;
  const sort = parseSort(params, ["name", "received", "internship", "fullTime", "won", "last", "outcome"] as const, { key: "received", dir: "desc" });
  const sorted = sortBy(rows, (r) => (sort.key === "name" ? r.name.toLowerCase() : sort.key === "last" ? time(r.last) : sort.key === "outcome" ? (outcome ? r.buckets[outcome] : r.received) : r[sort.key]), sort.dir);
  const pg = paginate(sorted, page, perPage);
  const chipHref = (b: PipelineBucket | "") => `${BASE}${toQueryString({ ...params, tab: "candidates", outcome: b, page: "", sort: sort.key === "outcome" && !b ? "" : params.sort ?? "" })}`;
  const chips: { key: PipelineBucket | ""; label: string; n: number }[] = [
    { key: "", label: "All", n: searched.length },
    ...PIPELINE_BUCKETS.map((b) => ({ key: b, label: PIPELINE_LABEL[b], n: counts[b] })),
  ];

  return (
    <div className="space-y-3">
      <nav aria-label="Candidates by offer status" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {chips.map((c) => {
          const on = outcome === c.key;
          return (
            <Link
              key={c.key || "all"}
              href={chipHref(c.key)}
              aria-current={on ? "page" : undefined}
              data-testid={`candidate-outcome-${c.key || "all"}`}
              className={cn(
                "inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11",
                on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "bg-[color:var(--admin-panel)] text-foreground hover:bg-[color:var(--admin-panel-2)]",
              )}
            >
              {c.key ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_CLASS[BUCKET_TONE[c.key]].dot)} /> : null}
              {c.label}
              <span className={cn("nums", on ? "opacity-80" : "text-text-subtle")}>{formatNumber(c.n)}</span>
            </Link>
          );
        })}
      </nav>
      <DataTable
        basePath={BASE}
        params={params}
        page={pg.page}
        pages={pg.pages}
        total={pg.total}
        perPage={perPage}
        rows={pg.rows}
        rowKey={(c) => c.internId}
        noun="candidates"
        caption={outcome ? `Candidates with a ${PIPELINE_LABEL[outcome].toLowerCase()} offer` : "Candidates who received proposals"}
        searchPlaceholder="Search candidate, email, phone, company…"
        filters={pickers}
        empty={
          search || params.company || params.intern || params.tz || params.guarantee || outcome
            ? { ...filteredEmpty(params, "candidates"), body: outcome ? `No candidate here has a ${PIPELINE_LABEL[outcome].toLowerCase()} offer with this search and these filters.` : filteredEmpty(params, "candidates").body }
            : { title: "No candidates yet", body: "Candidates appear here once a company sends them an offer." }
        }
        columns={[
          {
            header: "Candidate",
            sort: "name",
            cell: (c) => (
              <IdentityCell name={c.name} id={c.internId} href={`/admin/interns/${c.internId}`} sub={c.email ?? "-"} size="sm" className="max-w-64" />
            ),
          },
          ...(offersAccess.canOpen
            ? [{ header: "Proposals", cell: (c: (typeof rows)[number]) => <CandidateOffersButton internId={c.internId} candidateName={c.name} initialFilter={outcome || "all"} canPdf={offersAccess.canPdf} /> }]
            : []),
          { header: "Phone", cell: (c) => <span className="nums whitespace-nowrap">{c.phone ?? "-"}</span> },
          ...(outcome ? [{ header: PIPELINE_LABEL[outcome], sort: "outcome", align: "right" as const, cell: (c: (typeof rows)[number]) => <span className="font-medium text-foreground">{c.buckets[outcome]}</span> }] : []),
          { header: "Received", sort: "received", align: "right", cell: (c) => c.received },
          { header: "Internship", sort: "internship", align: "right", cell: (c) => c.internship },
          { header: "Full-time", sort: "fullTime", align: "right", cell: (c) => c.fullTime },
          { header: "Accepted or hired", sort: "won", align: "right", cell: (c) => c.won },
          { header: "Declined", align: "right", cell: (c) => c.lost },
          { header: "Open", align: "right", cell: (c) => c.open },
          {
            header: "Guarantee",
            cell: (c) => {
              const why = noGuarantee.get(c.internId);
              return why ? (
                <div className="min-w-44 max-w-56 whitespace-normal">
                  <p className="font-medium text-warning">Not eligible</p>
                  <p className="text-[0.8125rem] leading-snug text-foreground">{why}</p>
                </div>
              ) : (
                "Eligible"
              );
            },
          },
          {
            header: "From",
            cell: (c) => (
              <span className="block max-w-64 truncate" title={c.companies.join(", ")}>
                {c.companies.join(", ")}
              </span>
            ),
          },
          { header: "Last offer", sort: "last", cell: (c) => <span className="nums whitespace-nowrap">{formatDate(c.last)}</span> },
        ]}
      />
    </div>
  );
}

/** "View proposal" on a table row: the read-only proposal page (same read permission as this pipeline). */
function ViewProposalLink({ id }: { id: string }) {
  return (
    <Link href={`/admin/proposal-tracker/${encodeURIComponent(id)}`} className="whitespace-nowrap text-sm font-medium text-brand-700 hover:underline max-lg:inline-flex max-lg:min-h-11 max-lg:items-center">
      View proposal
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Expired: offers that lapsed or were closed (rules and the one definition: lib/admin/tracker.ts expiredProposals).
// ---------------------------------------------------------------------------------------------------------------

const REASON_SHORT: Record<ExpiryReason, string> = {
  no_reply_past_start: "No reply",
  unpaid_past_start: "Not paid",
  accepted_elsewhere: "Accepted elsewhere",
  admin_closed: "Closed by Findtern",
  withdrawn: "Withdrawn",
};
// A lapse that cost a hire is red; a closure someone chose is neutral.
const REASON_TONE = { no_reply_past_start: "warning", unpaid_past_start: "danger", accepted_elsewhere: "neutral", admin_closed: "neutral", withdrawn: "neutral" } as const;

function ExpiredTab({ params, page, perPage, search, pickers, rows }: TabProps & { rows: ExpiredRow[] }) {
  const reason = (EXPIRED_REASONS as string[]).includes(params.reason ?? "") ? (params.reason as ExpiryReason) : null;
  // Counts come from the rows before reason and search, so a chip never hides its own siblings.
  const counts = expiredCounts(rows);
  const now = new Date();
  const filtered = filterExpired(rows, { reason: reason ?? "", q: search, company: "", intern: "", tz: "", since: null, until: null });
  const sort = parseSort(params, ["candidate", "company", "start", "expired"] as const, { key: "expired", dir: "desc" });
  const sorted = sortBy(
    filtered,
    (r) =>
      sort.key === "candidate"
        ? nameOf(r).toLowerCase()
        : sort.key === "company"
          ? (r.companyName ?? "").toLowerCase()
          : sort.key === "start"
            ? offerFacts(r).startDay
            : time(r.at),
    sort.dir,
  );
  const pg = paginate(sorted, page, perPage);
  const chipHref = (r: ExpiryReason | null) => `${BASE}${toQueryString({ ...params, tab: "expired", reason: r ?? "", page: "" })}`;
  const chips: { key: ExpiryReason | null; label: string; n: number }[] = [
    { key: null, label: "All reasons", n: rows.length },
    ...EXPIRED_REASONS.map((r) => ({ key: r, label: REASON_SHORT[r], n: counts[r] })),
  ];
  const lapsed = headlineCount(counts);
  const filtersOn = Boolean(search || reason || params.company || params.intern || params.tz || params.from || params.to);

  return (
    <div className="space-y-3">
      <p className="text-sm text-text-subtle" data-testid="expired-summary">
        <span className="nums font-medium text-foreground">{formatNumber(lapsed)}</span> expired ({HEADLINE_REASONS.map((r) => `${formatNumber(counts[r])} ${REASON_SHORT[r].toLowerCase()}`).join(", ")}). Closed by hand, not counted as expired:{" "}
        <span className="nums">{formatNumber(counts.admin_closed)}</span> by Findtern, <span className="nums">{formatNumber(counts.withdrawn)}</span> withdrawn, so the list below is longer. An offer past its start date that has not been marked yet still shows, dated at the start of that day (India time).
      </p>
      <nav aria-label="Expiry reason" className="flex flex-wrap gap-2">
        {chips.map((c) => {
          const on = (reason ?? null) === c.key;
          return (
            <Link
              key={c.key ?? "all"}
              href={chipHref(c.key)}
              aria-current={on ? "page" : undefined}
              className={cn(buttonClass({ variant: on ? "primary" : "outline", size: "sm" }), "min-h-11 gap-2 max-sm:flex-1")}
            >
              {c.label}
              <span className="nums opacity-80">{formatNumber(c.n)}</span>
            </Link>
          );
        })}
      </nav>
      <DataTable
        basePath={BASE}
        params={params}
        page={pg.page}
        pages={pg.pages}
        total={pg.total}
        perPage={perPage}
        rows={pg.rows}
        rowKey={(r) => r.id}
        noun="expired offers"
        caption="Expired offers"
        searchPlaceholder="Search candidate, company, project…"
        filters={pickers}
        empty={
          filtersOn
            ? { title: "No expired offers match", body: "Nothing expired fits this reason, search and these filters.", action: { href: `${BASE}?tab=expired`, label: "Clear filters" } }
            : { title: "No expired offers", body: "Offers that go unanswered or unpaid past their start date, or that are closed or withdrawn, are listed here." }
        }
        columns={[
          {
            header: "Reason",
            cell: (r) => (
              <div className="min-w-0 max-w-44">
                <StatusBadge tone={REASON_TONE[r.reason]} label={EXPIRY_LABEL[r.reason]} className="h-auto min-h-6 max-w-44 whitespace-normal py-1 leading-snug" />
                {r.withdrawReason ? (
                  <p className={cn("mt-1 line-clamp-4 break-words text-xs", r.withdrawReason === NO_WITHDRAW_REASON ? "text-text-subtle" : "text-foreground")} title={r.withdrawReason} data-testid="withdraw-reason">
                    {r.withdrawReason}
                  </p>
                ) : null}
              </div>
            ),
          },
          {
            header: "Candidate",
            sort: "candidate",
            cell: (r) => <IdentityCell name={nameOf(r)} id={r.internId} href={`/admin/interns/${r.internId}`} sub={r.internEmail ?? "-"} size="sm" className="min-w-0" />,
          },
          {
            header: "Company and project",
            sort: "company",
            cell: (r) => (
              <div className="min-w-0">
                <Link href={`/admin/companies/${r.employerId}`} className="line-clamp-2 break-words font-medium text-foreground hover:underline" title={r.companyName ?? undefined}>
                  {r.companyName ?? "Company"}
                </Link>
                <p className="line-clamp-2 break-words text-xs text-text-subtle" title={r.projectName ?? undefined}>
                  {r.projectName ?? "Project"}
                </p>
              </div>
            ),
          },
          {
            header: "Offer and start",
            sort: "start",
            cell: (r) => {
              const f = offerFacts(r);
              return (
                <div>
                  <p className="nums font-medium text-foreground">{f.amountMinor == null ? "-" : `${formatMoney(f.amountMinor, f.currency)}${f.fullTime ? " CTC" : "/mo"}`}</p>
                  <p className="nums text-xs text-text-subtle">
                    {f.fullTime ? "Full-time" : `${f.months} mo`} · starts {formatDate(f.startDay)}
                  </p>
                </div>
              );
            },
          },
          {
            header: "Expired",
            sort: "expired",
            cell: (r) => {
              const d = daysSince(r.at, now);
              return r.at ? (
                <div>
                  <p className="nums text-foreground" title={`${formatIstStamp(r.at)} IST`}>
                    {r.atApprox ? "about " : ""}
                    {formatDate(r.at)}
                  </p>
                  <p className="text-xs text-text-subtle">
                    {d === 0 ? "today" : `${d} ${d === 1 ? "day" : "days"} ago`}
                    {r.persisted ? "" : " · not swept yet"}
                  </p>
                </div>
              ) : (
                <span className="text-text-subtle">Unknown</span>
              );
            },
          },
          { header: "", cell: (r) => <ViewProposalLink id={r.id} /> },
        ]}
      />
    </div>
  );
}
