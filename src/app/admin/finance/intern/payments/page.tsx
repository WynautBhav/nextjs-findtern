import type { Metadata } from "next";
import { ChevronRight } from "lucide-react";

import { IdentityCell, DataTable, type Column } from "@/components/admin/data-table";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { EnterPaymentButton } from "@/components/admin/finance/intern-payments-new";
import { PaymentStripTabs } from "@/components/admin/finance/intern-payments-strip";
import { NONE } from "@/components/admin/finance/section-view";
import { PayoutEditor } from "@/components/admin/payout-editor";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { PAYMENT_TYPES, internTabPath } from "@/lib/admin/finance/contract";
import { PAYMENT_COLUMN_KEYS, PAYMENT_HEADER, pageOf, parsePaymentFilters, paymentsView, type PaymentColumnKey, type PaymentRow } from "@/lib/admin/finance/intern-payments";
import { loadPaymentsData } from "@/lib/admin/finance/intern-payments-load";
import { allows } from "@/lib/admin/permissions";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Payments to candidates · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false, decimals: 2 });
const orNone = (v: React.ReactNode | null | undefined) => (v === null || v === undefined || v === "" ? NONE : v);
const n = (x: number) => x.toLocaleString("en-IN");

/** Every column of the list, keyed by the lib's ordered key list so the screen and the CSV cannot drift apart. */
const CELLS: Record<PaymentColumnKey, Omit<Column<PaymentRow>, "header">> = {
  name: { cell: (r) => <IdentityCell name={r.internName} id={r.internId} sub={r.email} /> },
  total: { numeric: true, cell: (r) => inr(r.totalMinor) },
  last: { numeric: true, cell: (r) => (r.lastMinor === null ? NONE : inr(r.lastMinor)) },
  category: { cell: (r) => orNone(r.category) },
  lastDate: { cell: (r) => (r.lastPaidAt ? formatDate(r.lastPaidAt) : NONE) },
  upcoming: { numeric: true, cell: (r) => (r.upcoming ? inr(r.upcoming.amountMinor) : NONE) },
  promo: { cell: (r) => orNone(r.promo) },
  upcomingTypes: { cell: (r) => orNone(r.upcoming?.label) },
  upcomingDate: {
    cell: (r) =>
      r.upcoming ? (
        <span className="inline-flex flex-wrap items-center gap-x-2">
          <span className="nums">{r.upcoming.scheduledFor ? formatDate(r.upcoming.scheduledFor) : NONE}</span>
          {r.upcoming.proposalId ? (
            <a
              href={`/api/admin/proposals/${encodeURIComponent(r.upcoming.proposalId)}/pdf`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center rounded-sm text-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              Offer
              <ChevronRight className="size-3.5" aria-hidden />
              <span className="sr-only"> (opens the offer PDF)</span>
            </a>
          ) : null}
        </span>
      ) : (
        NONE
      ),
  },
  reference: { cell: (r) => (r.lastReference ? <span className="font-mono text-[0.8125rem]">{r.lastReference}</span> : NONE) },
};

/**
 * Billing & payments › Intern › Payments to candidates (owner sketch 1, 2 Dec 2026): what Findtern paid out to
 * candidates, one row per candidate, with the next payment queued for them. The five figures are tabs (`?type=`); older
 * links (`?type=stipend&status=pending`, "Stipend payouts due") open the same list. ₹ only.
 */
export default async function InternPaymentsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const f = parsePaymentFilters(params);
  const req = parsePageRequest(params);
  const canWrite = allows((await getSession())?.permissions, ["transactions:write"]);
  const data = await loadPaymentsData().catch((e) => (console.error("[finance/intern/payments] load", e), null));

  const view = data ? paymentsView(data, f) : null;
  const overall = data ? paymentsView(data, { q: "" }).strip.total : 0;
  const coming = data ? new Set(data.upcoming.map((u) => u.internId)).size : 0;
  const subtitle = data ? `${inr(overall)} paid out so far. ${n(coming)} ${coming === 1 ? "candidate has" : "candidates have"} a payment coming.` : undefined;

  const pending = f.status === "pending";
  const typeLabel = f.type ? PAYMENT_TYPES[f.type].toLowerCase() : null;
  const columns: Column<PaymentRow>[] = [
    // The sketch's ten headers, word for word: they wrap to two lines rather than widen the table.
    ...PAYMENT_COLUMN_KEYS.map((k) => ({ header: PAYMENT_HEADER[k], headerClassName: "h-auto whitespace-normal leading-tight min-w-[5.5rem] max-w-[7.5rem]", ...CELLS[k] })),
    ...(pending && canWrite
      ? [
          {
            header: <span className="sr-only">Action</span>,
            label: "Action",
            cell: (r: PaymentRow) =>
              r.upcoming ? (
                <PayoutEditor payoutId={r.upcoming.id} initialReference={null} status="pending" summary={`${inr(r.upcoming.amountMinor)} ${r.upcoming.kind === "completion_bonus" ? "completion bonus" : "stipend"} to ${r.internName}`} />
              ) : null,
          } satisfies Column<PaymentRow>,
        ]
      : []),
  ];
  const exportQuery = toQueryString(Object.fromEntries(Object.entries({ type: f.type ?? "", status: f.status ?? "", q: f.q }).filter(([, v]) => v)));

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="payments" subtitle={subtitle} action={canWrite ? <EnterPaymentButton /> : undefined} />
      {view ? <PaymentStripTabs strip={view.strip} active={f.type} q={f.q} /> : null}
      {!view ? (
        <Panel>
          <AdminLoadError what="the payments" retryHref={internTabPath("payments")} />
        </Panel>
      ) : (
        <DataTable
          basePath={internTabPath("payments")}
          params={params}
          page={Math.min(req.page, Math.max(1, Math.ceil(view.rows.length / req.perPage)))}
          pages={Math.max(1, Math.ceil(view.rows.length / req.perPage))}
          total={view.rows.length}
          perPage={req.perPage}
          rows={pageOf(view.rows, req)}
          rowKey={(r) => r.internId}
          noun="candidates"
          caption="Payments to candidates"
          searchPlaceholder="Search name, email, reference ID"
          density="compact"
          filters={[{ key: "status", label: "Show", allLabel: "Paid so far", options: [{ value: "pending", label: "Upcoming payment" }] }]}
          exportHref={`/api/admin/finance/intern/payments/export${exportQuery}`}
          columns={columns}
          empty={{
            title: pending ? `No ${typeLabel ?? "payment"} coming up` : typeLabel ? `No ${typeLabel} paid yet` : "No payments to candidates yet",
            body: pending ? "Every queued payment has been paid." : "Payments appear here once a stipend, bonus, salary or refund is paid.",
          }}
        />
      )}
    </div>
  );
}
