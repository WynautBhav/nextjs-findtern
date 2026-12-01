import Link from "next/link";

import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { StatCard, StatGrid } from "@/components/admin/stat-card";
import { DataTable, IdentityCell, type Column } from "@/components/admin/data-table";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { canWrite } from "@/lib/admin/permissions";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";
import { gstSegmentsLine } from "@/lib/admin/gst-split";
import { filterCounts, filterSubscriptionRows, parseCurrency, parseStatusFilter, SOURCE_LABELS, STATUS_FILTER_LABELS, STATUS_FILTERS, type SubscriptionRow, type SubscriptionSummary } from "@/lib/subscription/admin-list";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import { GrantAccessButton, RowActions, SubscriptionNotice } from "./subscription-actions";

export const metadata = { title: "Subscriptions · Admin" };
export const dynamic = "force-dynamic";

const TONE: Record<SubscriptionRow["status"], StatusTone> = { active: "success", expiring: "warning", expired: "neutral", revoked: "danger", none: "neutral" };

function statusLabel(r: SubscriptionRow): string {
  if (r.status === "expiring") return r.daysLeft === 1 ? "Expiring in 1 day" : `Expiring in ${r.daysLeft ?? 0} days`;
  return r.status === "none" ? "None" : r.status[0].toUpperCase() + r.status.slice(1);
}

/** The revenue tile: ex-GST money in the currency it was paid in. Rupees lead; dollars ride in the caption and are never added to them. */
function revenueTile(revenue: SubscriptionSummary["revenue"], gst: SubscriptionSummary["gst"]): { value: string; hint: string } {
  const inr = revenue.INR;
  const usd = revenue.USD;
  const money = (minor: number, currency: string) => formatMoney(minor, currency, { zeroLabel: false });
  if (!inr && !usd) return { value: money(0, "INR"), hint: "No paid subscriptions yet" };
  const parts = [
    inr ? `${gstSegmentsLine(gst, (m) => money(m, "INR"))} GST on top` : null,
    inr && usd ? `${money(usd.exGstMinor, "USD")} paid in dollars` : null,
  ].filter(Boolean);
  if (!inr && usd) return { value: money(usd.exGstMinor, "USD"), hint: "Paid in dollars, no GST" };
  return { value: money(inr!.exGstMinor, "INR"), hint: parts.join(" · ") };
}

/** Findtern Pro employer subscriptions: who has it, until when, how they got it. Grant and revoke here; the price is in Pricing and fees. */
export default async function AdminSubscriptionsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const status = parseStatusFilter(params.status ?? params.tab);
  const now = new Date();
  const req = parsePageRequest(params);
  const mayWrite = canWrite((await getSession())?.permissions, "/api/admin/subscriptions");

  let loaded: Awaited<ReturnType<typeof loadSubscriptionRows>> | null = null;
  try {
    loaded = await loadSubscriptionRows(now);
  } catch (error) {
    console.error("[admin/subscriptions] load failed", error);
  }

  const header = (
    <AdminPageHeader
      title="Subscriptions"
      subtitle="Companies on Findtern Pro: who is active, who is about to end, and who has lapsed. Grant or revoke access here; the price and length are under Pricing and fees."
      action={mayWrite ? <GrantAccessButton /> : undefined}
    />
  );
  if (!loaded) {
    return (
      <div>
        {header}
        <Panel>
          <AdminLoadError what="the subscriptions list" retryHref="/admin/subscriptions" />
        </Panel>
      </div>
    );
  }

  const counts = filterCounts(loaded.rows, now);
  const currency = parseCurrency(params.currency);
  const filtered = filterSubscriptionRows(loaded.rows, { status, q: req.search, currency, now });
  const revenue = revenueTile(loaded.summary.revenue, loaded.summary.gst);
  const pages = Math.max(1, Math.ceil(filtered.length / req.perPage));
  const current = Math.min(req.page, pages);
  const shown = filtered.slice((current - 1) * req.perPage, current * req.perPage);
  const tabHref = (s: string) => `/admin/subscriptions${toQueryString({ ...(s === "all" ? {} : { status: s }), q: req.search, currency })}`;
  const csvHref = `/api/admin/subscriptions${toQueryString({ format: "csv", status: status === "all" ? "" : status, q: req.search, currency })}`;

  const columns: Column<SubscriptionRow>[] = [
    { header: "Company", cell: (r) => <IdentityCell name={r.company} id={r.employerId} sub={r.email} href={`/admin/companies/${encodeURIComponent(r.employerId)}`} /> },
    { header: "Status", cell: (r) => <StatusBadge tone={TONE[r.status]} label={statusLabel(r)} /> },
    { header: "Started", cell: (r) => <span className="whitespace-nowrap">{r.startedAt ? formatDate(r.startedAt) : "-"}</span> },
    { header: "Ends", cell: (r) => <span className="whitespace-nowrap">{r.endsAt ? formatDate(r.endsAt) : "-"}</span> },
    { header: "Days left", numeric: true, cell: (r) => (r.daysLeft === null ? <span className="text-text-subtle">-</span> : <span className="nums">{r.daysLeft}</span>) },
    {
      header: "Source",
      cell: (r) => (
        <div>
          <span className="whitespace-nowrap">{r.source ? SOURCE_LABELS[r.source] : "-"}</span>
          {r.note ? (
            <span className="block max-w-40 truncate text-[0.8125rem] text-text-subtle" title={r.note}>
              {r.note}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      header: "Fee ex-GST",
      numeric: true,
      cell: (r) => {
        const amount = r.source === "promo" ? <span className="text-text-subtle">Waived</span> : r.feeExGstMinor === null ? "-" : formatMoney(r.feeExGstMinor, r.currency ?? "INR", { zeroLabel: false });
        return (
          <div className="flex flex-col items-end">
            <span>{amount}</span>
            {r.source === "paid" && r.gstMinor ? <span className="text-[0.8125rem] text-text-subtle">+ {gstSegmentsLine({ cgstMinor: r.cgstMinor ?? 0, sgstMinor: r.sgstMinor ?? 0, igstMinor: r.igstMinor ?? 0, totalMinor: r.gstMinor }, (m) => formatMoney(m, r.currency ?? "INR", { zeroLabel: false }))}</span> : r.source === "paid" && r.currency === "USD" ? <span className="text-[0.8125rem] text-text-subtle">Export, no GST</span> : null}
            {r.source !== "manual" && r.promoCode ? <span className="nums text-[0.8125rem] text-text-subtle">{r.promoCode}{(r.discountMinor ?? 0) > 0 ? ` · ${r.discountPercent != null ? `${r.discountPercent}% · ` : ""}−${formatMoney(r.discountMinor ?? 0, r.currency ?? "INR", { zeroLabel: false })}` : " · not recorded"}</span> : null}
            {r.orderRef ? (
              <Link
                href={`/admin/orders?q=${encodeURIComponent(r.orderRef)}`}
                title={`Open order ${r.orderRef}`}
                className="inline-flex min-h-11 items-center rounded-sm text-[0.8125rem] text-brand-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                View order
              </Link>
            ) : null}
          </div>
        );
      },
    },
    ...(mayWrite
      ? [
          {
            header: <span className="sr-only">Actions</span>,
            label: "Actions",
            cell: (r: SubscriptionRow) => <RowActions company={{ id: r.employerId, name: r.company }} canRevoke={r.active} grantLabel={r.active ? "Extend" : "Grant"} />,
            className: "text-right",
          } satisfies Column<SubscriptionRow>,
        ]
      : []),
  ];

  return (
    <div>
      {header}
      {!loaded.enabled ? (
        <p role="status" className="mb-4 rounded-apple-sm bg-accent-100 px-4 py-3 text-sm text-accent-700">
          Findtern Pro is switched off in Pricing and fees: employers cannot buy it and nobody has access. The list below shows what each company holds for when it is switched on.
        </p>
      ) : null}
      <SubscriptionNotice />
      <StatGrid cols={4} label="Findtern Pro figures" className="mb-6">
        <StatCard label="Active" value={counts.active} hint="Everyone with access now" href={tabHref("active")} />
        <StatCard label="Expiring in 30 days" value={counts.expiring} hint="Reminders go out at 30 and 7 days" tone={counts.expiring > 0 ? "warning" : "neutral"} href={tabHref("expiring")} />
        <StatCard label="Expired" value={counts.expired} hint="Access has ended" href={tabHref("expired")} />
        <StatCard label="Revenue ex-GST" value={revenue.value} hint={revenue.hint} fit />
      </StatGrid>
      <section className="space-y-4">
        <AdminTabs
          label="Subscription status"
          active={status}
          items={STATUS_FILTERS.map((s) => ({ key: s, label: STATUS_FILTER_LABELS[s], count: counts[s], href: tabHref(s) }))}
        />
        <DataTable<SubscriptionRow>
          basePath="/admin/subscriptions"
          params={params}
          page={current}
          pages={pages}
          total={filtered.length}
          perPage={req.perPage}
          columns={columns}
          rows={shown}
          rowKey={(r) => r.employerId}
          noun="subscriptions"
          caption="Findtern Pro subscriptions (one plan)"
          searchPlaceholder="Search company or email"
          filters={[{ key: "currency", label: "Currency", options: [{ value: "INR", label: "INR" }, { value: "USD", label: "USD" }] }]}
          exportHref={csvHref}
          empty={{
            title: loaded.rows.length === 0 ? "No subscriptions yet" : "Nothing in this view",
            body: loaded.rows.length === 0 ? "When a company buys Findtern Pro, or you grant it access, it shows up here." : "No company is in this status right now. Pick another tab above.",
          }}
        />
      </section>
    </div>
  );
}
