import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";

import { DataTable, IdentityCell, parseSort, type Column } from "@/components/admin/data-table";
import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { PayoutEditor } from "@/components/admin/payout-editor";
import { RowInvoiceButton } from "@/components/admin/row-invoice-button";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonLink } from "@/components/ui/button";
import { DateRangeForm } from "@/components/admin/date-range-form";
import { PayoutRunDesk } from "@/components/admin/payouts/payout-run-desk";
import { StatCard } from "@/components/admin/stat-card";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { StatusBadge } from "@/components/admin/status-badge";
import { HeatGuide } from "@/components/admin/heat/heat-guide";
import { HeatMark } from "@/components/admin/heat/heat-mark";
import type { Heat } from "@/lib/admin/heat";
import { PAYOUT_HEAT_GUIDE, parseHeatBand } from "@/lib/admin/payout-heat";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import {
  DUE_FILTERS,
  DUE_SORTS,
  dueHeatView,
  duesTotals,
  filterDues,
  heatDues,
  loadPayouts,
  loadPayoutsWithHeat,
  loadCollegePayouts,
  loadPlacementDues,
  PAYOUT_LIST_SORTS,
  payoutSourceLabel,
  type DueFilter,
  type HeatedDueRow,
  type HeatedPayoutRow,
} from "@/lib/admin/payout-list";
import { COLLEGE_PAYOUT_STATUS_FILTERS, collegePayoutStatusLabel, collegePayoutTotals, filterCollegePayouts, type CollegePayoutRow } from "@/lib/admin/college-payouts";
import { ledgerTiles } from "@/lib/admin/payout-tiles";
import { loadCompletionBonuses } from "@/lib/admin/completion-bonus-list";
import {
  BONUS_FILTERS,
  BONUS_STATUS_LABEL,
  bonusBandLabel,
  bonusStatusOf,
  bonusTotals,
  filterBonuses,
  type BonusFilter,
  type BonusRow,
} from "@/lib/admin/completion-bonus-rows";
import { buildPayoutRun, istDayKey, type PayoutRun } from "@/lib/admin/payout-run";
import { payoutKindLabel } from "@/lib/admin/payout-kind";
import { formatDate, formatMoney } from "@/lib/format";
import { getSession } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { allows } from "@/lib/admin/permissions";

export const metadata: Metadata = { title: "Payouts" };

const BASE = "/admin/payouts";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: "₹0" });
/** Rupees and dollars side by side, never one converted total. */
const pair = (m: Money) => formatMoneyTotal(m, "split");

/** The Heat filter, the same on both tabs. */
const HEAT_FILTER = {
  key: "heat",
  label: "Heat",
  allLabel: "Any heat",
  options: [
    { value: "hot", label: "Hot" },
    { value: "warm", label: "Warm" },
    { value: "calm", label: "Calm" },
    { value: "closed", label: "Closed" },
  ],
};

/** The Heat cell: the mark, or a dash for a row with nothing left to do. */
function HeatCell({ heat, id }: { heat: Heat | null; id: string }) {
  return heat ? (
    <HeatMark heat={heat} id={id} />
  ) : (
    <span className="text-text-subtle" title="Closed: nothing to do">
      –<span className="sr-only">Closed: nothing to do</span>
    </span>
  );
}

/** Heat column: first click sorts hottest first. */
function heatColumn<T extends { heat: Heat | null }>(idOf: (r: T) => string): Column<T> {
  return { header: "Heat", sort: "heat", firstDir: "desc", className: "whitespace-nowrap", cell: (r) => <HeatCell heat={r.heat} id={idOf(r)} /> };
}


// Old admin order: Employer dues first (and the default), then intern payouts. College payouts and the run desk follow.
const TABS = ["dues", "payouts", "bonuses", "college", "run"] as const;

/** A row of KPI tiles: two across on a phone (an odd last tile fills its row), one row from xl. */
function TileRow({ cols, children }: { cols: 3 | 5; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-[var(--admin-gap)] max-sm:[&>*:last-child:nth-child(odd)]:col-span-2",
        cols === 5 ? "sm:grid-cols-3 min-[1700px]:grid-cols-5" : "sm:grid-cols-3",
      )}
    >
      {children}
    </div>
  );
}

const linkClass = "rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ADVICE_LINK = "inline-flex items-center gap-1 whitespace-nowrap rounded-sm text-sm font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11";
const dash = <span className="text-text-subtle">-</span>;

/**
 * Money out: three lists, as the legacy Payouts and Dues page had them (admin-payouts.tsx), plus the run desk.
 *
 *  - Intern payouts: every payout row, the ledger staff settle against the bank statement.
 *  - Employer dues: every hired placement with what is still owed on it, which is where new payouts start,
 *    on the candidate's page (a payout is always one month of one placement, ADP-29).
 *  - College payouts: colleges withdrawing their placement incentives.
 *  - Run desk: today's payout run.
 */
export default async function AdminPayouts({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  // A link with a payout status and no tab (the dashboard's "pending payouts") still opens Intern payouts.
  const tab = (TABS as readonly string[]).includes(params.tab ?? "") ? (params.tab as (typeof TABS)[number]) : params.status ? "payouts" : "dues";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Payouts"
        subtitle="Money going out to interns and colleges, and what is still owed on every placement."
        action={
          <>
            <ButtonLink href={`${BASE}${toQueryString(params)}`} variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              <RefreshCw className="size-4" aria-hidden />
              Refresh
            </ButtonLink>
            <ButtonLink href="/admin/transactions?view=payouts" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Transactions
            </ButtonLink>
          </>
        }
      />

      <AdminTabs
        label="Payout views"
        active={tab}
        items={[
          { key: "dues", label: "Employer dues", href: `${BASE}?tab=dues` },
          { key: "payouts", label: "Intern payouts", href: `${BASE}?tab=payouts` },
          { key: "bonuses", label: "Completion bonuses", href: `${BASE}?tab=bonuses` },
          { key: "college", label: "College payouts", href: `${BASE}?tab=college` },
          { key: "run", label: "Run desk", href: `${BASE}?tab=run` },
        ]}
      />

      {tab === "payouts" ? <PayoutsView params={params} /> : null}
      {tab === "bonuses" ? <BonusesView params={params} /> : null}
      {tab === "dues" ? <DuesView params={params} /> : null}
      {tab === "college" ? <CollegeView params={params} /> : null}
      {tab === "run" ? (
        <Suspense fallback={<RunDeskSkeleton />}>
          <RunDesk />
        </Suspense>
      ) : null}
    </div>
  );
}

/** The payout run desk. A failed read hides the figures, never the tabs. */
async function RunDesk() {
  const now = new Date();
  let run: PayoutRun | null = null;
  try {
    // Paid-out comes from the ledger (same source as the Intern payouts tiles, stipends only),
    // not from per-placement links, which most paid payouts do not carry.
    const [dues, ledger] = await Promise.all([
      loadPlacementDues(),
      loadPayouts({}, { offset: 0, limit: 1, sort: "scheduled", dir: "desc" }),
    ]);
    run = buildPayoutRun(dues, istDayKey(now), ledger.paid.inr);
  } catch (e) {
    console.error("[admin/payouts run]", e);
  }
  return <PayoutRunDesk run={run} now={now} />;
}

function RunDeskSkeleton() {
  return (
    <div aria-hidden className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <div className="h-64 animate-pulse rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)]" />
        <div className="h-64 animate-pulse rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)]" />
      </div>
      <div className="h-36 animate-pulse rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)]" />
    </div>
  );
}

/* ── Intern payouts ─────────────────────────────────────────────────── */

async function PayoutsView({ params }: { params: Record<string, string> }) {
  const canPay = allows((await getSession())?.permissions, ["transactions:write"]);
  const req = parsePageRequest(params);
  // Default: hottest first, then paid and other closed rows newest first.
  const sort = parseSort(params, PAYOUT_LIST_SORTS, { key: "heat", dir: "desc" });

  let data: Awaited<ReturnType<typeof loadPayoutsWithHeat>>;
  try {
    data = await loadPayoutsWithHeat(params, { offset: req.offset, limit: req.perPage, sort: sort.key, dir: sort.dir });
  } catch (e) {
    console.error("[admin/payouts]", e);
    return (
      <Panel>
        <AdminLoadError what="payouts" retryHref={`${BASE}${toQueryString(params)}`} />
      </Panel>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / req.perPage));
  const exportParams = Object.fromEntries(Object.entries(params).filter(([k]) => !["tab", "page", "per"].includes(k)));
  const filtered = Boolean(params.q || params.status || params.kind || params.currency || params.from || params.to || parseHeatBand(params.heat));
  // The tiles ignore the heat filter, as before: they count the whole filtered ledger.
  const tiles = ledgerTiles({ ...data, total: data.allTotal });

  // Legacy column order (Intern, Employer, Source, Amount, INR Value, Status, Method, Reference, Paid At,
  // Created), then Heat and the action. The project, the payout kind, the ops note and the due date ride as
  // second lines in the cell they belong to.
  const columns: Column<HeatedPayoutRow>[] = [
    {
      header: "Intern",
      cell: (r) => (
        <IdentityCell name={r.internName || "Candidate"} id={r.internId} href={`/admin/interns/${r.internId}`} className="max-w-56" sub={r.internEmail} />
      ),
    },
    {
      header: "Employer",
      cell: (r) =>
        r.companyName ? (
          <span className="block max-w-48">
            {r.employerId ? (
              <Link href={`/admin/companies/${r.employerId}`} className={linkClass}>
                {r.companyName}
              </Link>
            ) : (
              r.companyName
            )}
            {r.projectName ? <span className="block truncate text-xs text-text-subtle">{r.projectName}</span> : null}
          </span>
        ) : (
          dash
        ),
    },
    { header: "Source", className: "whitespace-nowrap", cell: (r) => payoutSourceLabel(r.source) },
    {
      header: "Amount",
      sort: "amount",
      numeric: true,
      className: "whitespace-nowrap",
      cell: (r) => (
        <>
          <span className="font-semibold text-foreground">{formatMoney(r.amountMinor, r.currency === "USD" ? "USD" : "INR", { zeroLabel: "₹0" })}</span>
          <span className={cn("block text-xs", r.kind === "completion_bonus" ? "font-semibold text-foreground" : "font-normal text-text-subtle")}>{payoutKindLabel(r.kind)}</span>
        </>
      ),
    },
    {
      header: "Status",
      cell: (r) => (
        <span className="flex flex-col items-start gap-1 max-lg:items-end">
          <StatusBadge status={r.status} />
          {r.fundedByWaiver ? <StatusBadge tone="neutral" label="Funded by promo waiver" /> : null}
        </span>
      ),
    },
    { header: "Method", className: "capitalize", cell: (r) => r.method || "bank" },
    {
      header: "Reference",
      className: "nums",
      cell: (r) => (
        <>
          {r.referenceId ? <span className="break-all">{r.referenceId}</span> : dash}
          {r.opsNote ? <span className="block max-w-48 truncate text-xs text-text-subtle" title={r.opsNote}>{r.opsNote}</span> : null}
        </>
      ),
    },
    {
      header: "Paid at",
      sort: "paid",
      className: "nums whitespace-nowrap",
      cell: (r) => (r.paidAt ? formatDate(r.paidAt) : dash),
    },
    {
      header: "Created",
      sort: "created",
      className: "nums whitespace-nowrap",
      cell: (r) => (
        <>
          {r.createdAt ? formatDate(r.createdAt) : "-"}
          {r.scheduledFor && !r.paidAt ? <span className="block text-xs text-text-subtle">Due {formatDate(r.scheduledFor)}</span> : null}
        </>
      ),
    },
    heatColumn<HeatedPayoutRow>((r) => r.id),
    {
      header: <span className="sr-only">Action</span>,
      pin: "end",
      cell: (r) => (
        <div className="flex flex-col items-end gap-0.5">
          {/* The payment advice the intern downloads, opened here with Download PDF (one builder: lib/payout-receipt payoutReceiptOf). */}
          {r.status === "paid" ? <RowInvoiceButton link={{ kind: "payout", id: r.id }} label={`${r.internName || "payout"} ${r.id.slice(-6)}`} text="Payment advice" className={ADVICE_LINK} /> : null}
          {canPay ? (
            <PayoutEditor
              payoutId={r.id}
              status={r.status}
              initialReference={r.referenceId}
              initialNote={r.opsNote}
              summary={`${formatMoney(r.amountMinor, r.currency === "USD" ? "USD" : "INR", { zeroLabel: "₹0" })} ${payoutKindLabel(r.kind).toLowerCase()}`}
              person={{ name: r.internName || "Candidate", email: r.internEmail, phone: r.internPhone }}
            />
          ) : r.status === "paid" ? null : (
            dash
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <h2 className="sr-only">Intern payouts</h2>
      <TileRow cols={5}>
        <StatCard
          label="Paid"
          value={pair(tiles.paid)}
          hint={data.bonusPaid.inr > 0 || data.bonusPaid.usd > 0 ? `${tiles.paidCount.toLocaleString("en-IN")} transactions, ${pair(data.bonusPaid)} of it bonuses` : `${tiles.paidCount.toLocaleString("en-IN")} transactions`}
        />
        <StatCard featured label="Pending" value={pair(tiles.pending)} hint={`${tiles.pendingCount.toLocaleString("en-IN")} transactions`} />
        <StatCard label="Total" value={pair(tiles.total)} hint="Paid plus pending, rupees and dollars apart" />
        <StatCard label="Total records" value={tiles.totalCount.toLocaleString("en-IN")} hint={filtered ? "Matching the filters" : "All statuses"} />
        <StatCard
          label="Failed transfers"
          value={tiles.failedCount.toLocaleString("en-IN")}
          hint={tiles.failedCount > 0 ? "Retry from Employer dues" : "None"}
          tone={tiles.failedCount > 0 ? "warning" : "neutral"}
        />
      </TileRow>

      <HeatGuide guide={PAYOUT_HEAT_GUIDE} />

      <DataTable<HeatedPayoutRow>
        basePath={BASE}
        params={params}
        page={Math.min(req.page, pages)}
        pages={pages}
        total={data.total}
        perPage={req.perPage}
        rows={data.rows}
        columns={columns}
        noun="payouts"
        caption="Intern payouts"
        density="compact"
        searchPlaceholder="Intern, employer or reference"
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              { value: "paid", label: "Paid" },
              { value: "pending", label: "Pending" },
              { value: "failed", label: "Failed" },
            ],
          },
          {
            key: "kind",
            label: "Kind",
            allLabel: "All",
            options: [
              { value: "stipend", label: "Stipend" },
              { value: "completion_bonus", label: "Completion bonus" },
            ],
          },
          {
            key: "currency",
            label: "Currency",
            options: [
              { value: "INR", label: "INR" },
              { value: "USD", label: "USD" },
            ],
          },
          HEAT_FILTER,
        ]}
        extraControls={<DateRangeForm params={params} fromLabel="Created from" />}
        exportHref={`/api/admin/payouts/export${toQueryString({ ...exportParams, view: "payouts" })}`}
        empty={
          filtered
            ? { title: "No payouts match", body: "Nothing matches these filters. Clear the search or widen the dates.", action: { href: `${BASE}?tab=payouts`, label: "Clear filters" } }
            : {
                title: "No payouts yet",
                body: "Payouts are created from a hired placement's dues on the candidate's page. Open Employer dues to see who is owed.",
                action: { href: `${BASE}?tab=dues`, label: "See employer dues" },
              }
        }
      />
    </>
  );
}

/* ── Completion bonuses ─────────────────────────────────────────────── */

/**
 * Who earned a completion bonus and whether it has been paid. The rows are the internships (completion_bonus_at set) joined to
 * their one bonus payout, so Paid / Pending here are the same rows as Intern payouts with Kind = Completion bonus.
 */
async function BonusesView({ params }: { params: Record<string, string> }) {
  const canPay = allows((await getSession())?.permissions, ["transactions:write"]);
  const req = parsePageRequest(params);
  const filter = (BONUS_FILTERS as readonly string[]).includes(params.show ?? "") ? (params.show as BonusFilter) : "all";

  let all: BonusRow[];
  try {
    all = await loadCompletionBonuses();
  } catch (e) {
    console.error("[admin/payouts bonuses]", e);
    return (
      <Panel>
        <AdminLoadError what="completion bonuses" retryHref={`${BASE}${toQueryString(params)}`} />
      </Panel>
    );
  }

  const rows = filterBonuses(all, filter, params.q ?? "");
  const totals = bonusTotals(rows);
  const pages = Math.max(1, Math.ceil(rows.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = rows.slice((page - 1) * req.perPage, page * req.perPage);
  const filtered = Boolean(params.q || params.show);

  const columns: Column<BonusRow>[] = [
    { header: "Intern", cell: (r) => <IdentityCell name={r.internName} id={r.internId} href={`/admin/interns/${r.internId}`} className="max-w-56" sub={r.internEmail} /> },
    {
      header: "Company",
      cell: (r) =>
        r.companyName ? (
          <span className="block max-w-48">
            {r.employerId ? (
              <Link href={`/admin/companies/${r.employerId}`} className={linkClass}>
                {r.companyName}
              </Link>
            ) : (
              r.companyName
            )}
            {r.projectName ? <span className="block truncate text-xs text-text-subtle">{r.projectName}</span> : null}
          </span>
        ) : (
          dash
        ),
    },
    { header: "Completed on", className: "nums whitespace-nowrap", cell: (r) => (r.completedAt ? formatDate(r.completedAt) : dash) },
    { header: "Score band", className: "whitespace-nowrap", cell: (r) => bonusBandLabel(r.bandId) ?? dash },
    {
      header: "Bonus",
      numeric: true,
      className: "whitespace-nowrap",
      cell: (r) => (r.amountMinor === null ? dash : <span className="font-semibold text-foreground">{formatMoney(r.amountMinor, "INR", { zeroLabel: "₹0" })}</span>),
    },
    {
      header: "Status",
      cell: (r) => {
        const s = bonusStatusOf(r.payoutStatus);
        return (
          <span className="flex flex-col items-start gap-1 max-lg:items-end">
            <StatusBadge tone={s === "paid" ? "success" : s === "failed" ? "danger" : s === "pending" ? "warning" : "neutral"} label={BONUS_STATUS_LABEL[s]} />
            {s === "paid" && r.paidAt ? <span className="nums text-xs text-text-subtle">{formatDate(r.paidAt)}</span> : null}
          </span>
        );
      },
    },
    {
      header: <span className="sr-only">Action</span>,
      pin: "end",
      cell: (r) => {
        const s = bonusStatusOf(r.payoutStatus);
        if (s === "paid") {
          return (
            <div className="flex flex-col items-end gap-0.5">
              {r.referenceId ? <span className="nums break-all text-xs text-text-subtle">{r.referenceId}</span> : dash}
              {r.payoutId ? <RowInvoiceButton link={{ kind: "payout", id: r.payoutId }} label={`${r.internName} bonus`} text="Payment advice" className={ADVICE_LINK} /> : null}
            </div>
          );
        }
        if (!canPay) return dash;
        if (s === "pending" && r.payoutId) {
          return (
            <PayoutEditor
              payoutId={r.payoutId}
              status="pending"
              initialReference={r.referenceId}
              summary={`${formatMoney(r.amountMinor ?? 0, "INR", { zeroLabel: "₹0" })} completion bonus`}
              person={{ name: r.internName, email: r.internEmail, phone: r.internPhone ?? null }}
            />
          );
        }
        // No payout row, or a failed one: handled from Billing (log it) or the candidate's payments tab (retry).
        return (
          <Link href={s === "failed" ? `/admin/interns/${r.internId}?tab=payments` : "/admin/billing"} className={linkClass}>
            {s === "failed" ? "Open payments" : "Log in Billing"}
          </Link>
        );
      },
    },
  ];

  return (
    <>
      <h2 className="sr-only">Completion bonuses</h2>
      <TileRow cols={3}>
        <StatCard featured label="Eligible, not paid" value={inr(totals.owedMinor)} hint={`${totals.owedCount.toLocaleString("en-IN")} bonuses${totals.notCreatedCount ? `, ${totals.notCreatedCount.toLocaleString("en-IN")} not created` : ""}`} tone={totals.owedCount > 0 ? "warning" : "neutral"} />
        <StatCard label="Paid" value={inr(totals.paidMinor)} hint={`${totals.paidCount.toLocaleString("en-IN")} bonuses`} />
        <StatCard label="Completed internships" value={totals.total.toLocaleString("en-IN")} hint={filtered ? "Matching the filters" : "With a bonus earned"} />
      </TileRow>

      <DataTable<BonusRow>
        basePath={BASE}
        params={params}
        page={page}
        pages={pages}
        total={rows.length}
        perPage={req.perPage}
        rows={shown}
        columns={columns}
        noun="bonuses"
        caption="Completion bonuses"
        density="compact"
        searchPlaceholder="Intern, company or project"
        filters={[
          {
            key: "show",
            label: "Show",
            allLabel: "All",
            options: [
              { value: "owed", label: "Eligible, not paid" },
              { value: "paid", label: "Paid" },
            ],
          },
        ]}
        empty={
          filtered
            ? { title: "No bonuses match", body: "Nothing matches this search or filter.", action: { href: `${BASE}?tab=bonuses`, label: "Clear filters" } }
            : { title: "No completed internships yet", body: "A bonus is created when the company marks the internship completed." }
        }
      />
    </>
  );
}

/* ── Employer dues ──────────────────────────────────────────────────── */

async function DuesView({ params }: { params: Record<string, string> }) {
  const req = parsePageRequest(params);
  const filter = (DUE_FILTERS as readonly string[]).includes(params.due ?? "") ? (params.due as DueFilter) : "all";

  let all: Awaited<ReturnType<typeof loadPlacementDues>>;
  try {
    all = await loadPlacementDues();
  } catch (e) {
    console.error("[admin/payouts dues]", e);
    return (
      <Panel>
        <AdminLoadError what="placement dues" retryHref={`${BASE}${toQueryString(params)}`} />
      </Panel>
    );
  }

  const rows = filterDues(all, filter, params.q ?? "");
  // The tiles count the placements before the heat filter; the table shows the heat filter and order.
  const totals = duesTotals(rows);
  const band = parseHeatBand(params.heat);
  const sort = parseSort(params, DUE_SORTS, { key: "heat", dir: "desc" });
  let listed: HeatedDueRow[];
  try {
    listed = dueHeatView(await heatDues(rows), band, sort.key, sort.dir);
  } catch (e) {
    console.error("[admin/payouts dues heat]", e);
    return (
      <Panel>
        <AdminLoadError what="placement dues" retryHref={`${BASE}${toQueryString(params)}`} />
      </Panel>
    );
  }
  const pages = Math.max(1, Math.ceil(listed.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = listed.slice((page - 1) * req.perPage, page * req.perPage);
  const filtered = Boolean(params.q || params.due || band);
  const exportParams = Object.fromEntries(Object.entries(params).filter(([k]) => ["q", "due", "heat", "sort", "dir"].includes(k)));

  // Legacy column order (Intern, Employer, Project, Start Date, Months, Currency, Monthly, Total, Paid, Due,
  // Next Payment), then Heat and the new Employer paid column. Amounts are the intern's stipend in INR.
  const columns: Column<HeatedDueRow>[] = [
    {
      header: "Intern",
      cell: (d) => <IdentityCell name={d.internName} id={d.internId} href={`/admin/interns/${d.internId}?tab=payments`} className="max-w-56" />,
    },
    {
      header: "Employer",
      cell: (d) => (
        <span className="block max-w-48">
          <Link href={`/admin/companies/${d.employerId}`} className={linkClass}>
            {d.companyName}
          </Link>
          {d.fundedByWaiver ? <StatusBadge tone="neutral" label="Funded by promo waiver" className="mt-1" /> : null}
        </span>
      ),
    },
    { header: "Project", cell: (d) => <span className="block max-w-48 truncate">{d.projectName}</span> },
    { header: "Start date", className: "nums whitespace-nowrap", cell: (d) => (d.startDate ? formatDate(d.startDate) : dash) },
    {
      header: "Months (paid/total)",
      className: "nums whitespace-nowrap",
      cell: (d) => (
        <span className="flex items-center gap-1.5">
          <span>
            <span className="font-semibold text-foreground">{d.paidMonths}</span>
            <span className="text-text-subtle"> / {d.months}</span>
          </span>
          {d.remainingMonths <= 0 ? <StatusBadge tone="success" label="Done" /> : null}
        </span>
      ),
    },
    { header: "Currency", cell: (d) => d.employer?.currency ?? dash },
    {
      header: "Monthly",
      numeric: true,
      className: "whitespace-nowrap",
      cell: (d) => (d.monthlyShareMinor > 0 ? <span className="font-semibold text-foreground">{inr(d.monthlyShareMinor)}</span> : <span className="text-text-subtle" title="Score below 6: no stipend">None</span>),
    },
    { header: "Total", numeric: true, className: "whitespace-nowrap", cell: (d) => inr(d.totalShareMinor) },
    { header: "Paid", numeric: true, className: "whitespace-nowrap text-success", cell: (d) => inr(d.paidMinor) },
    {
      header: "Due",
      numeric: true,
      className: "whitespace-nowrap",
      cell: (d) => (d.remainingMinor > 0 ? <span className="font-semibold text-foreground">{inr(d.remainingMinor)}</span> : dash),
    },
    {
      header: "Next payment",
      sort: "next",
      firstDir: "asc",
      className: "nums whitespace-nowrap",
      cell: (d) =>
        d.pending ? (
          <StatusBadge tone="warning" label="Payout pending" />
        ) : d.nextDate && d.remainingMinor > 0 ? (
          formatDate(d.nextDate)
        ) : (
          dash
        ),
    },
    heatColumn<HeatedDueRow>((d) => d.proposalId),
    {
      header: "Employer paid",
      cell: (d) =>
        d.employer ? (
          <span className="block min-w-40">
            <span className="nums">{d.employer.paidInFull ? "In full" : `${d.employer.paidMonths} of ${d.employer.months} months`}</span>
            {d.employer.dueMinor > 0 ? (
              <span className="nums block text-xs text-text-subtle">{formatMoney(d.employer.dueMinor, d.employer.currency)} still to pay</span>
            ) : null}
            {d.aheadOfEmployer ? (
              <span className="mt-1 flex items-center gap-1 text-xs font-medium text-warning">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                Next month not paid by employer yet
              </span>
            ) : null}
          </span>
        ) : (
          dash
        ),
    },
  ];

  return (
    <>
      <h2 className="sr-only">Employer dues</h2>
      <TileRow cols={5}>
        <StatCard label="Active dues" value={totals.active.toLocaleString("en-IN")} hint="Placements with months left to pay" />
        <StatCard label="Completed" value={totals.completed.toLocaleString("en-IN")} hint="Fully paid" />
        <StatCard featured label="Total due" value={inr(totals.dueMinor)} hint={filtered ? "Outstanding, matching the filters" : "Outstanding amount"} tone={totals.dueMinor > 0 ? "warning" : "neutral"} />
        <StatCard label="Paid against placements" value={inr(totals.paidMinor)} hint={`Payouts linked to these placements, of ${inr(totals.totalMinor)}`} />
        <StatCard label="Employers still owe" value={pair(totals.employerDue)} hint="Stipend base, before fee and GST, in each employer's own currency" />
      </TileRow>

      <HeatGuide guide={PAYOUT_HEAT_GUIDE} />

      <DataTable<HeatedDueRow>
        basePath={BASE}
        params={params}
        page={page}
        pages={pages}
        total={listed.length}
        perPage={req.perPage}
        rows={shown}
        columns={columns}
        noun="placements"
        caption="Employer dues by hired placement"
        density="compact"
        searchPlaceholder="Intern, employer or project"
        filters={[
          {
            key: "due",
            label: "Status",
            allLabel: "All",
            options: [
              { value: "active", label: "Active" },
              { value: "upcoming", label: "Has upcoming" },
              { value: "completed", label: "Completed" },
            ],
          },
          HEAT_FILTER,
        ]}
        exportHref={`/api/admin/payouts/export${toQueryString({ ...exportParams, view: "dues" })}`}
        empty={
          filtered
            ? { title: "No placements match", body: "Nothing matches this search or filter.", action: { href: `${BASE}?tab=dues`, label: "Clear filters" } }
            : { title: "No hired placements yet", body: "Once an employer pays for a hire, the placement and its stipend months appear here." }
        }
      />
      <p className="text-sm text-text-subtle">
        To pay a month, open the intern and use <span className="font-medium text-foreground">Create payout</span> on the placement&apos;s row: it is prefilled with the
        month owed and refuses a second payout while one is pending.
      </p>
    </>
  );
}

/* ── College payouts ────────────────────────────────────────────────── */

async function CollegeView({ params }: { params: Record<string, string> }) {
  const req = parsePageRequest(params);

  let all: CollegePayoutRow[];
  try {
    all = await loadCollegePayouts();
  } catch (e) {
    console.error("[admin/payouts college]", e);
    return (
      <Panel>
        <AdminLoadError what="college payouts" retryHref={`${BASE}${toQueryString(params)}`} />
      </Panel>
    );
  }

  const status = (COLLEGE_PAYOUT_STATUS_FILTERS as readonly string[]).includes(params.status ?? "") ? params.status : undefined;
  const rows = filterCollegePayouts(all, { q: params.q, status });
  const totals = collegePayoutTotals(rows);
  const pages = Math.max(1, Math.ceil(rows.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = rows.slice((page - 1) * req.perPage, page * req.perPage);
  const filtered = Boolean(params.q || status);
  const exportParams = Object.fromEntries(Object.entries(params).filter(([k]) => ["q", "status"].includes(k)));

  // A college payout is a withdrawal of the college's wallet balance, not tied to one drive, so there is no
  // Drive column. A request is settled (paid with a bank reference, or declined) from the Colleges page.
  const columns: Column<CollegePayoutRow>[] = [
    {
      header: "College",
      cell: (r) => (
        <Link href={`/admin/colleges/${r.collegeId}`} className={cn(linkClass, "font-medium text-foreground")}>
          {r.collegeName}
        </Link>
      ),
    },
    { header: "Amount", numeric: true, className: "whitespace-nowrap font-semibold text-foreground", cell: (r) => inr(r.amountMinor) },
    {
      header: "Status",
      cell: (r) => <StatusBadge tone={r.status === "requested" ? "warning" : undefined} status={r.status} label={collegePayoutStatusLabel(r.status)} />,
    },
    { header: "Reference", className: "nums", cell: (r) => (r.referenceId ? <span className="break-all">{r.referenceId}</span> : dash) },
    { header: "Paid at", className: "nums whitespace-nowrap", cell: (r) => (r.paidAt ? formatDate(r.paidAt) : dash) },
    { header: "Created", className: "nums whitespace-nowrap", cell: (r) => (r.createdAt ? formatDate(r.createdAt) : dash) },
    { header: "Note", cell: (r) => (r.notes ? <span className="block max-w-56 truncate" title={r.notes}>{r.notes}</span> : dash) },
  ];

  return (
    <>
      <h2 className="sr-only">College payouts</h2>
      <TileRow cols={3}>
        <StatCard label="Paid" value={inr(totals.paidMinor)} hint={`${totals.paidCount.toLocaleString("en-IN")} payouts`} />
        <StatCard featured label="Pending" value={inr(totals.pendingMinor)} hint={`${totals.pendingCount.toLocaleString("en-IN")} awaiting a transfer`} tone={totals.pendingCount > 0 ? "warning" : "neutral"} />
        <StatCard label="Total" value={inr(totals.totalMinor)} hint={`Paid plus pending, of ${totals.total.toLocaleString("en-IN")} requests`} />
      </TileRow>

      <DataTable<CollegePayoutRow>
        basePath={BASE}
        params={params}
        page={page}
        pages={pages}
        total={rows.length}
        perPage={req.perPage}
        rows={shown}
        columns={columns}
        rowKey={(r) => r.id}
        noun="college payouts"
        caption="Money paid out to colleges"
        density="compact"
        searchPlaceholder="College or reference"
        filters={[
          {
            key: "status",
            label: "Status",
            options: [
              { value: "paid", label: "Paid" },
              { value: "pending", label: "Pending" },
              { value: "rejected", label: "Rejected" },
              { value: "failed", label: "Failed" },
            ],
          },
        ]}
        exportHref={`/api/admin/payouts/export${toQueryString({ ...exportParams, view: "college" })}`}
        empty={
          filtered
            ? { title: "No college payouts match", body: "Nothing matches this search or filter.", action: { href: `${BASE}?tab=college`, label: "Clear filters" } }
            : { title: "No college payouts yet", body: "A college's withdrawal of its placement incentives appears here once it asks for one." }
        }
      />
    </>
  );
}
