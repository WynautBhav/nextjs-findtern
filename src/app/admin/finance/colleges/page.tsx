import type { Metadata } from "next";

import { CollegeBonusTable, CollegeInvoicesTable, CollegeWithdrawalsTable } from "@/components/admin/finance/college-billing-tables";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import type { CollegeBillingSummary } from "@/lib/admin/finance/college-billing";
import { loadCollegeBilling } from "@/lib/admin/finance/colleges-load";
import { COLLEGE_TAB_LABEL, financeHref, VIEWS } from "@/lib/admin/finance/contract";
import { allows } from "@/lib/admin/permissions";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Colleges · Finance · Admin" };
export const dynamic = "force-dynamic";

type View = (typeof VIEWS.colleges)[number];
const inr = (m: number) => formatMoney(m, "INR", { zeroLabel: false }) || "₹0";
const n = (v: number) => v.toLocaleString("en-IN");

/**
 * The summary bar over every tab (owner notebook, 5 Dec 2026). Its one detail of its own: the candidates as one line,
 * the college-linked part filled, so the split reads at a glance.
 */
function Summary({ s }: { s: CollegeBillingSummary }) {
  const share = s.candidates ? Math.round((s.collegeCandidates / s.candidates) * 100) : 0;
  const tiles: { label: string; value: string; sub?: string; attention?: boolean }[] = [
    { label: "Total colleges", value: n(s.colleges) },
    { label: "Total paid", value: inr(s.paidMinor), sub: "Seat fees, GST included" },
    { label: "Pending", value: inr(s.pendingMinor), sub: s.pendingMinor ? "Invoices not paid yet" : "Nothing unpaid", attention: s.pendingMinor > 0 },
    { label: "Seats purchased", value: n(s.seatsPurchased) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-rule)] shadow-[var(--admin-shadow)] lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)]">
      {tiles.map((t) => (
        <div key={t.label} className="min-w-0 bg-[color:var(--admin-panel)] px-[var(--admin-pad-panel)] py-4">
          <dt className="flex items-center gap-1.5 text-sm text-text-subtle">
            {t.attention ? <span aria-hidden className="size-1.5 rounded-full bg-warning" /> : null}
            {t.label}
          </dt>
          <dd className="nums mt-1 text-xl font-semibold tabular-nums tracking-[-0.01em] text-foreground sm:text-2xl">{t.value}</dd>
          {t.sub ? <dd className="mt-0.5 truncate text-xs text-text-subtle">{t.sub}</dd> : null}
        </div>
      ))}
      <div className="col-span-2 min-w-0 bg-[color:var(--admin-panel)] px-[var(--admin-pad-panel)] py-4 lg:col-span-1">
        <dt className="text-sm text-text-subtle">Candidates from colleges</dt>
        <dd className="nums mt-1 text-xl font-semibold tabular-nums tracking-[-0.01em] text-foreground sm:text-2xl">
          {n(s.collegeCandidates)} <span className="text-base font-normal text-text-subtle">of {n(s.candidates)} onboarded</span>
        </dd>
        <dd className="mt-2">
          <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${share}% of onboarded candidates are linked to a college`}>
            <span className="h-full rounded-full bg-[color:var(--admin-tile)] transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${share}%` }} />
          </span>
          <span className="mt-1 flex justify-between text-xs text-text-subtle nums">
            <span>{share}% college</span>
            <span>{n(s.candidates - s.collegeCandidates)} signed up on their own</span>
          </span>
        </dd>
      </div>
    </dl>
  );
}

/**
 * Billing & payments › College (owner notebook, 5 Dec 2026): the summary bar, then Invoices (default), College Bonus and
 * College Bonus Withdrawals. The view keys are the old ones (orders, bonuses, requests) so earlier links still land.
 */
export default async function FinanceCollegesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view: View = (VIEWS.colleges as readonly string[]).includes(params.view) ? (params.view as View) : "orders";
  const [data, session] = await Promise.all([loadCollegeBilling().catch((e) => (console.error("[finance/colleges] load", e), null)), getSession()]);
  const canWrite = allows(session?.permissions, ["transactions:write"]);
  const waiting = data ? data.bonus.filter((r) => r.request).length : 0;
  const tabs = VIEWS.colleges.map((k) => ({ key: k as string, label: COLLEGE_TAB_LABEL[k], href: financeHref("colleges", { view: k }), count: k === "bonuses" && waiting ? waiting : undefined }));

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="colleges" view={view} subtitle={data ? `${n(data.summary.colleges)} colleges · ${inr(data.summary.paidMinor)} paid${waiting ? ` · ${waiting} ${waiting === 1 ? "withdrawal" : "withdrawals"} waiting` : ""}` : undefined} />
      {data ? <Summary s={data.summary} /> : null}
      <ViewTabs label="College billing" active={view} items={tabs} />
      {data && view === "orders" ? <CollegeInvoicesTable rows={data.invoices} colleges={data.colleges} /> : null}
      {data && view === "bonuses" ? <CollegeBonusTable rows={data.bonus} colleges={data.colleges} canWrite={canWrite} /> : null}
      {data && view === "requests" ? <CollegeWithdrawalsTable rows={data.withdrawals} colleges={data.colleges} /> : null}
      {!data ? (
        <Panel>
          <AdminLoadError what="college billing" retryHref={financeHref("colleges")} />
        </Panel>
      ) : null}
    </div>
  );
}
