import type { Metadata } from "next";

import { pillRow, SectionView, type PillRow, type WorkLink } from "@/components/admin/finance/section-view";
import type { Column } from "@/components/admin/data-table";
import type { Money } from "@/lib/admin/billing/currency";
import { VIEWS } from "@/lib/admin/finance/contract";
import { parseEmployerFilters, type CompanyRow, type PaymentRow } from "@/lib/admin/finance/employers";
import { loadEmployerCompanies, loadEmployerPayments, loadEmployerPro, loadEmployerRefundsView, loadEmployerSurplus } from "@/lib/admin/finance/employers-load";
import type { SurplusRow } from "@/lib/admin/employer-credits-load";
import type { EmployerRefundRow } from "@/lib/admin/employer-refunds";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Employers · Finance · Admin" };
export const dynamic = "force-dynamic";

type View = (typeof VIEWS.employers)[number];
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
/** ₹ and $ side by side, never added raw; the combined figure (₹100 = $1) is said separately where it is shown. */
const both = (x: Money) => [x.inr || !x.usd ? m(x.inr, "INR") : null, x.usd ? m(x.usd, "USD") : null].filter(Boolean).join(" + ");
const who = (name: string, sub?: string | null) => (
  <span className="block min-w-0">
    <span className="block truncate text-sm font-medium text-foreground">{name}</span>
    {sub ? <span className="block truncate text-xs text-text-subtle">{sub}</span> : null}
  </span>
);
const TYPE = { internship: "Internship", fulltime: "Full-time", mixed: "Both", other: "Not linked to a hire" } as const;
const CHANNEL = { drive: "Drive", normal: "Normal", mixed: "Mixed" } as const;
const PAY_STATUS = { pending: "Pending", completed: "Paid" };
const SURPLUS_STATUS = { pending: "To decide", rolled_over: "Rolled over" };
const PRO_STATUS = { active: "Active", expiring: "Expiring", renewals: "Renewal due", expired: "Expired" };
const gstText = (g: { cgstMinor: number; sgstMinor: number; igstMinor: number }, cur: string) =>
  cur === "USD" ? "Export, no GST" : g.igstMinor ? `IGST ${m(g.igstMinor, cur)}` : g.cgstMinor ? `CGST+SGST ${m(g.cgstMinor + g.sgstMinor, cur)}` : "None";

const WORK: Record<View, WorkLink[]> = {
  payments: [{ label: "Orders and refunds", href: "/admin/orders" }],
  surplus: [{ label: "Roll over or refund", href: "/admin/billing?tab=employer" }],
  refunds: [{ label: "Employer refunds", href: "/admin/refunds?tab=employer" }],
  pro: [{ label: "Manage subscriptions", href: "/admin/subscriptions" }],
  companies: [{ label: "Companies", href: "/admin/companies" }],
};

const PAYMENTS: Column<PaymentRow>[] = [
  { header: "Company", cell: (r) => who(r.company, r.candidates) },
  { header: "Type", cell: (r) => TYPE[r.type] },
  { header: "Channel", cell: (r) => (r.channel ? CHANNEL[r.channel] : "None") },
  { header: "Amount", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "Promo", cell: (r) => (r.promo?.codeLabel ? `${r.promo.codeLabel}${r.promo.discountMinor ? ` · −${m(r.promo.discountMinor, r.currency)}` : ""}` : "None") },
  { header: "GST", numeric: true, cell: (r) => gstText(r.gst, r.currency) },
  { header: "Refunded", numeric: true, cell: (r) => (r.refundedMinor ? m(r.refundedMinor, r.currency) : "None") },
  { header: "Invoice", cell: (r) => r.invoice?.number ?? "None" },
  { header: "Status", cell: (r) => (r.state === "paid" ? "Paid" : <span className="text-text-subtle">Pending</span>) },
  { header: "Date", cell: (r) => formatDate(r.at) },
];
const SURPLUS: Column<SurplusRow>[] = [
  { header: "Company", cell: (r) => who(r.companyName, r.internName) },
  { header: "Month", cell: (r) => r.month },
  { header: "Hours paid / worked", numeric: true, cell: (r) => `${r.hoursPaid} / ${r.hoursWorked}` },
  { header: "Surplus", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "GST inside", numeric: true, cell: (r) => m(r.gstMinor, r.currency) },
  { header: "Status", cell: (r) => SURPLUS_STATUS[r.status] },
];
const REFUNDS: Column<EmployerRefundRow>[] = [
  { header: "Company", cell: (r) => who(r.companyName, `Order ${r.orderId}`) },
  { header: "Amount", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "How", cell: (r) => (r.source === "manual" ? "Manual (NEFT / SWIFT)" : "Razorpay") },
  { header: "Reference", cell: (r) => r.reference ?? "None" },
  { header: "Reason", cell: (r) => r.reason ?? "None" },
  { header: "Date", cell: (r) => formatDate(r.at) },
];
type ProRow = Awaited<ReturnType<typeof loadEmployerPro>>["rows"][number];
const PRO: Column<ProRow>[] = [
  { header: "Company", cell: (r) => who(r.company, r.email) },
  { header: "Status", cell: (r) => (r.renewal ? "Renewal due" : r.active ? "Active" : r.status === "expiring" ? "Expiring" : "Expired") },
  { header: "Ends", cell: (r) => formatDate(r.endsAt) },
  { header: "Days left", numeric: true, cell: (r) => (r.daysLeft ?? "None") },
  { header: "Paid (no GST)", numeric: true, cell: (r) => (r.feeExGstMinor == null ? "Granted" : m(r.feeExGstMinor, r.currency ?? "INR")) },
  { header: "GST", numeric: true, cell: (r) => (r.gstMinor ? m(r.gstMinor, r.currency ?? "INR") : "None") },
];
const COMPANIES: Column<CompanyRow>[] = [
  { header: "Company", cell: (r) => who(r.company, `${r.orders} ${r.orders === 1 ? "order" : "orders"}`) },
  { header: "Pays in", cell: (r) => r.currencies.join(" + ") || "None" },
  { header: "Paid", numeric: true, cell: (r) => both(r.paid) },
  { header: "Together (₹100 = $1)", numeric: true, cell: (r) => m(r.combinedMinor, "INR") },
  { header: "Refunded", numeric: true, cell: (r) => both(r.refunded) },
  { header: "Left on contracts", numeric: true, cell: (r) => both(r.dues) },
];

/** Employers: hiring payments, timesheet surplus, refunds, Findtern Pro and per-company money, ₹ and $ kept apart. */
export default async function FinanceEmployersPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view: View = (VIEWS.employers as readonly string[]).includes(params.view) ? (params.view as View) : "payments";
  const f = parseEmployerFilters(params);
  const req = parsePageRequest(params);
  const page = <T,>(rows: T[]) => rows.slice(req.offset, req.offset + req.perPage);
  const fail = (e: unknown) => (console.error("[finance/employers] load", e), null);
  const common = { section: "employers" as const, view, views: VIEWS.employers.map((k) => ({ key: k })), params, page: req.page, perPage: req.perPage, work: WORK[view] };
  const currency = (c?: Record<string, number>): PillRow => pillRow("currency", "Currency", c);

  if (view === "surplus") {
    const r = await loadEmployerSurplus(f).catch(fail);
    return (
      <SectionView
        {...common}
        failed={!r}
        pills={[pillRow("status", "Status", r?.facets.status, SURPLUS_STATUS), currency(r?.facets.currency)]}
        finding={r ? `${r.summary.counts.pending} to decide (${both(r.summary.pending)}) · ${r.summary.counts.rolledOver} rolled over (${both(r.summary.rolledOver)})` : undefined}
        noun="surplus credits"
        columns={SURPLUS}
        rows={page(r?.rows ?? [])}
        total={r?.total ?? 0}
        rowKey={(x) => x.id}
      />
    );
  }
  if (view === "refunds") {
    const r = await loadEmployerRefundsView(f).catch(fail);
    return (
      <SectionView
        {...common}
        failed={!r}
        pills={[currency(r?.facets.currency)]}
        finding={r ? `${r.summary.count} refunds to ${r.summary.companies} ${r.summary.companies === 1 ? "company" : "companies"} · ${both(r.summary.total)}` : undefined}
        noun="refunds"
        columns={REFUNDS}
        rows={page(r?.rows ?? [])}
        total={r?.total ?? 0}
        rowKey={(x) => x.refundId}
      />
    );
  }
  if (view === "pro") {
    const r = await loadEmployerPro(f).catch(fail);
    return (
      <SectionView
        {...common}
        failed={!r}
        pills={[pillRow("status", "Status", r?.facets.status, PRO_STATUS), currency(r?.facets.currency)]}
        finding={r ? `${r.summary.active} active · ${r.summary.renewals} renewals due · ${r.summary.expired} expired · paid ${both(r.summary.paid)}` : undefined}
        noun="subscriptions"
        columns={PRO}
        rows={page(r?.rows ?? [])}
        total={r?.total ?? 0}
        rowKey={(x) => x.employerId}
      />
    );
  }
  if (view === "companies") {
    const r = await loadEmployerCompanies(f).catch(fail);
    return (
      <SectionView
        {...common}
        failed={!r}
        pills={[currency(r?.facets.currency)]}
        finding={r ? `${r.summary.companies} companies · paid ${both(r.summary.paid)} (${m(r.summary.paidCombined.minor, "INR")} together) · left on contracts ${both(r.summary.dues)}` : undefined}
        noun="companies"
        columns={COMPANIES}
        rows={page(r?.rows ?? [])}
        total={r?.total ?? 0}
        rowKey={(x) => x.employerId}
      />
    );
  }
  const r = await loadEmployerPayments(f).catch(fail);
  return (
    <SectionView
      {...common}
      failed={!r}
      pills={[pillRow("status", "Status", r?.facets.status, PAY_STATUS), pillRow("type", "Type", r?.facets.type), pillRow("channel", "Channel", r?.facets.channel), currency(r?.facets.currency)]}
      finding={r ? `${r.summary.counts.paid} paid (${both(r.summary.paid)}) · ${r.summary.counts.pending} pending (${both(r.summary.pending)})` : undefined}
      noun="payments"
      columns={PAYMENTS}
      rows={page(r?.rows ?? [])}
      total={r?.total ?? 0}
      rowKey={(x) => `${x.state}:${x.id}`}
    />
  );
}
