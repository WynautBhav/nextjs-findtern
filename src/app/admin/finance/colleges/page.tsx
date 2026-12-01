import type { Metadata } from "next";

import { NONE, pillRow, SectionView, type WorkLink } from "@/components/admin/finance/section-view";
import { StatusBadge } from "@/components/admin/status-badge";
import type { Column } from "@/components/admin/data-table";
import { VIEWS } from "@/lib/admin/finance/contract";
import type { BonusRow, CollegeOrderView, ListFilter, RequestRow } from "@/lib/admin/finance/colleges";
import { loadCollegeBonusesView, loadCollegeOrdersView, loadCollegeRequestsView } from "@/lib/admin/finance/colleges-load";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Colleges · Finance · Admin" };
export const dynamic = "force-dynamic";

type View = (typeof VIEWS.colleges)[number];
const inr = (m: number) => formatMoney(m, "INR", { zeroLabel: false });
const STATUS = { pending: "Pending", completed: "Completed" };
const who = (name: string, sub?: string | null) => (
  <span className="block min-w-0">
    <span className="block truncate text-sm font-medium text-foreground">{name}</span>
    {sub ? <span className="block truncate text-xs text-text-subtle">{sub}</span> : null}
  </span>
);
const state = (s: string) => <StatusBadge tone={s === "completed" ? "success" : s === "pending" ? "warning" : "neutral"} label={(STATUS as Record<string, string>)[s] ?? "Other"} />;

const WORK: Record<View, WorkLink[]> = {
  orders: [{ label: "College billing", href: "/admin/billing?tab=college" }],
  bonuses: [{ label: "College payouts", href: "/admin/payouts?tab=college" }],
  requests: [{ label: "Pay a withdrawal", href: "/admin/payouts?tab=college" }],
};

const ORDERS: Column<CollegeOrderView>[] = [
  { header: "College", cell: (r) => who(r.collegeName, r.invoiceNumber ? `Invoice ${r.invoiceNumber}` : null) },
  { header: "Seats bought / issued / used", numeric: true, cell: (r) => `${r.seatsBought} / ${r.seatsIssued} / ${r.seatsRedeemed}` },
  { header: "Paid", numeric: true, cell: (r) => (r.feePaidMinor ? inr(r.feePaidMinor) : NONE) },
  { header: "Pending", numeric: true, cell: (r) => (r.pendingMinor ? inr(r.pendingMinor) : NONE) },
  { header: "GST", numeric: true, cell: (r) => (r.gst.igstMinor ? `IGST ${inr(r.gst.igstMinor)}` : r.gst.cgstMinor ? `CGST+SGST ${inr(r.gst.cgstMinor + r.gst.sgstMinor)}` : NONE) },
  { header: "College code", cell: (r) => (r.codeAudit.codeLabel ? `${r.codeAudit.codeLabel} · ${r.codeAudit.unredeemed} unused` : NONE) },
  { header: "Status", cell: (r) => state(r.state) },
  { header: "Date", cell: (r) => formatDate(r.paidAt ?? r.createdAt) },
];
const BONUSES: Column<BonusRow>[] = [
  { header: "Intern", cell: (r) => who(r.internName, r.role) },
  { header: "College", cell: (r) => r.collegeName },
  { header: "Bonus", numeric: true, cell: (r) => inr(r.bonusMinor) },
  { header: "Completed", cell: (r) => formatDate(r.completedAt) },
  { header: "Where it is", cell: (r) => r.status },
];
const REQUESTS: Column<RequestRow>[] = [
  { header: "College", cell: (r) => who(r.collegeName, r.lines.length ? `${r.lines.length} ${r.lines.length === 1 ? "intern" : "interns"}` : null) },
  { header: "Kind", cell: (r) => (r.kind === "withdrawal" ? "Withdrawal" : "Rollover") },
  { header: "Amount", numeric: true, cell: (r) => inr(r.amountMinor) },
  { header: "Made of", cell: (r) => <span className="text-xs text-text-subtle">{r.lines.map((l) => `${l.name} ${inr(l.allocatedMinor)}`).join(", ") || NONE}</span> },
  { header: "Reference", cell: (r) => r.referenceId ?? NONE },
  { header: "Status", cell: (r) => state(r.state) },
  { header: "Asked", cell: (r) => formatDate(r.requestedAt) },
];

/** Colleges: seat orders, the per-intern completion bonus ledger, and rollover vs withdrawal requests. ₹ only. */
export default async function FinanceCollegesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view: View = (VIEWS.colleges as readonly string[]).includes(params.view) ? (params.view as View) : "orders";
  const f: ListFilter = { status: params.status === "pending" || params.status === "completed" ? params.status : undefined, college: params.college || undefined, q: params.q };
  const req = parsePageRequest(params);
  const page = <T,>(rows: T[]) => rows.slice(req.offset, req.offset + req.perPage);
  const fail = (e: unknown) => (console.error("[finance/colleges] load", e), null);
  const pills = (c?: { pending: number; completed: number }) => [pillRow("status", "Status", c ? { pending: c.pending, completed: c.completed } : undefined, STATUS)];
  const common = { section: "colleges" as const, view, views: VIEWS.colleges.map((k) => ({ key: k })), params, page: req.page, perPage: req.perPage, work: WORK[view] };

  if (view === "bonuses") {
    const r = await loadCollegeBonusesView(f).catch(fail);
    const sum = r?.rows.reduce((s, x) => s + x.bonusMinor, 0) ?? 0;
    return <SectionView {...common} failed={!r} pills={pills(r?.counts)} stats={r ? [{ label: "Bonuses", value: r.rows.length.toLocaleString("en-IN") }, { label: "Total", value: inr(sum) }] : undefined} noun="bonuses" columns={BONUSES} rows={page(r?.rows ?? [])} total={r?.rows.length ?? 0} rowKey={(x) => x.id} />;
  }
  if (view === "requests") {
    const r = await loadCollegeRequestsView(f).catch(fail);
    return <SectionView {...common} failed={!r} pills={pills(r?.counts)} stats={r ? [{ label: "Waiting", value: r.counts.pending.toLocaleString("en-IN"), attention: r.counts.pending > 0 }, { label: "To pay", value: inr(r.pendingMinor) }] : undefined} noun="requests" columns={REQUESTS} rows={page(r?.rows ?? [])} total={r?.rows.length ?? 0} rowKey={(x) => x.id} />;
  }
  const r = await loadCollegeOrdersView(f).catch(fail);
  return (
    <SectionView
      {...common}
      failed={!r}
      pills={pills(r?.counts)}
      stats={
        r
          ? [
              { label: "Orders", value: r.rows.length.toLocaleString("en-IN") },
              { label: "Paid", value: inr(r.totals.feePaidMinor) },
              { label: "Pending", value: inr(r.totals.pendingMinor), attention: r.totals.pendingMinor > 0 },
              { label: "Seats bought", value: r.totals.seatsBought.toLocaleString("en-IN"), sub: `${r.totals.seatsRedeemed.toLocaleString("en-IN")} used` },
            ]
          : undefined
      }
      noun="seat orders"
      columns={ORDERS}
      rows={page(r?.rows ?? [])}
      total={r?.rows.length ?? 0}
      rowKey={(x) => x.id}
    />
  );
}
