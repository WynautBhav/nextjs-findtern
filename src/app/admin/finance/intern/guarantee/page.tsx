import type { Metadata } from "next";
import Link from "next/link";

import { GuaranteeRefundButton } from "@/app/admin/refunds/guarantee-actions";
import { DataTable, type Column } from "@/components/admin/data-table";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { ViewTabs } from "@/components/admin/finance/intern-promo-views";
import { NONE, StatStrip, type Stat } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { StatusBadge } from "@/components/admin/status-badge";
import { FILTERS, internTabPath } from "@/lib/admin/finance/contract";
import type { GuaranteeViewRow } from "@/lib/admin/finance/candidates";
import { loadCandidateGuarantee } from "@/lib/admin/finance/candidates-load";
import { GUARANTEE_COLUMNS, guaranteeFinding, guaranteeScreen, guaranteeStatusLabel, parseGuaranteeFilters, type GuaranteeColumnKey } from "@/lib/admin/finance/intern-guarantee";
import { canWrite } from "@/lib/admin/permissions";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";
import type { GuaranteeRefundStatus } from "@/lib/guarantee-refund";

export const metadata: Metadata = { title: "Guaranteed internship · Intern billing · Finance · Admin" };
export const dynamic = "force-dynamic";

const n = (x: number) => x.toLocaleString("en-IN");
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const students = (count: number) => `${n(count)} ${count === 1 ? "student" : "students"}`;
const TONE: Record<GuaranteeRefundStatus, "success" | "warning" | "danger" | "info" | "neutral"> = { not_started: "neutral", running: "info", due: "warning", overdue: "danger", not_eligible: "neutral", refunded: "success" };

/** What each column draws; headers and which columns are figures come from GUARANTEE_COLUMNS, the list the CSV reads too. */
const CELLS: Record<GuaranteeColumnKey, (r: GuaranteeViewRow) => React.ReactNode> = {
  student: (r) => (
    <Link href={`/admin/interns/${r.internId}`} className="block max-w-56 truncate text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      {r.internName}
    </Link>
  ),
  email: (r) => <span className="block max-w-56 truncate text-text-subtle">{r.email}</span>,
  paid: (r) => inr(r.paidMinor),
  refundable: (r) => (r.guaranteeStatus === "not_eligible" ? NONE : inr(r.refundableMinor)),
  eligible: (r) => (r.guaranteeStatus === "not_eligible" || !r.eligibleOn ? NONE : <span className="whitespace-nowrap">{formatDate(`${r.eligibleOn}T06:00:00Z`)}</span>),
  stands: (r) => <span className="block max-w-72 text-pretty text-[0.8125rem] text-text-subtle">{r.text}</span>,
  status: (r) => <StatusBadge tone={TONE[r.guaranteeStatus]} label={guaranteeStatusLabel(r)} />,
};

const EVERY_ROW = { offset: 0, perPage: Number.MAX_SAFE_INTEGER };

/** Billing & payments › Intern › Guaranteed internship: who the 6-month guarantee covers, what is due back now, and the refund itself on the row. */
export default async function InternGuaranteePage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const f = parseGuaranteeFilters(params);
  const req = parsePageRequest(params);
  const mayRefund = canWrite((await getSession())?.permissions, "/api/admin/refunds");

  let all: GuaranteeViewRow[] | null = null;
  try {
    all = (await loadCandidateGuarantee({ q: "" }, EVERY_ROW)).rows;
  } catch (e) {
    console.error("[finance/intern/guarantee] load", e);
  }
  if (!all) {
    return (
      <div className="container-page section-y space-y-[var(--admin-gap)]">
        <InternHeader tab="guarantee" />
        <Panel>
          <AdminLoadError what="the guarantee refunds" retryHref={internTabPath("guarantee")} />
        </Panel>
      </div>
    );
  }

  const screen = guaranteeScreen(all, f);
  const s = screen.strip;
  const pages = Math.max(1, Math.ceil(screen.rows.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = screen.rows.slice((page - 1) * req.perPage, page * req.perPage);

  const stats: Stat[] = [
    { label: "Students covered", value: n(s.covered), sub: `of ${n(s.students)} on the list` },
    { label: "Due now", value: inr(s.due.minor), sub: students(s.due.count), attention: s.due.count > 0 },
    { label: "Coming up", value: inr(s.upcoming.minor), sub: students(s.upcoming.count) },
    { label: "Refunded", value: inr(s.refunded.minor), sub: students(s.refunded.count) },
  ];
  const tab = (key: "all" | keyof typeof FILTERS.status, label: string, count: number) => ({
    key, label, count, active: (f.status ?? "all") === key,
    href: `${internTabPath("guarantee")}${toQueryString({ ...params, status: key === "all" ? "" : key, page: "" })}`,
  });
  const columns: Column<GuaranteeViewRow>[] = [
    ...GUARANTEE_COLUMNS.map((c) => ({ header: c.header, numeric: c.numeric, cell: CELLS[c.key] })),
    {
      header: <span className="sr-only">Refund</span>,
      label: "Refund",
      pin: "end",
      className: "text-right",
      cell: (r) => {
        if (r.canRefund && mayRefund && r.target) return <GuaranteeRefundButton internId={r.internId} name={r.internName} amountMinor={r.refundableMinor} currency="INR" />;
        if (r.canRefund && mayRefund) return <span className="text-xs text-text-subtle">Not paid through Razorpay</span>;
        if ((r.guaranteeStatus === "due" || r.guaranteeStatus === "overdue") && !r.canRefund) {
          return (
            <Link href={`${internTabPath("payments")}?type=refund`} className="text-xs font-medium text-foreground underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Refund started
            </Link>
          );
        }
        return null;
      },
    },
  ];

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="guarantee" subtitle={guaranteeFinding(all)} />
      <ViewTabs
        label="Guarantee refund views"
        items={[tab("all", "All", screen.counts.all), tab("due", "Due now", screen.counts.due), tab("pending", "Pending", screen.counts.pending), tab("completed", "Completed", screen.counts.completed)]}
      />
      <StatStrip stats={stats} />
      <DataTable
        basePath={internTabPath("guarantee")}
        params={params}
        page={page}
        pages={pages}
        total={screen.rows.length}
        perPage={req.perPage}
        rows={shown}
        rowKey={(r) => r.internId}
        columns={columns}
        noun="students"
        caption="Guaranteed internship refunds"
        searchPlaceholder="Search name or email"
        exportHref={`/api/admin/finance/intern/guarantee/export${toQueryString({ ...params, page: "" })}`}
        empty={{ title: "No students here", body: "Students appear when they have paid and their AI interview score is live." }}
      />
    </div>
  );
}
