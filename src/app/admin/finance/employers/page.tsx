import type { Metadata } from "next";

import { NONE, pillRow, SectionView, type PillRow, type WorkLink } from "@/components/admin/finance/section-view";
import { StatusBadge } from "@/components/admin/status-badge";
import type { Column } from "@/components/admin/data-table";
import type { Money } from "@/lib/admin/billing/currency";
import { employerLeadTabs, VIEWS } from "@/lib/admin/finance/contract";
import { EmployerDashboard } from "./employer-dashboard";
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
const count = (n: number, noun: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? noun : `${noun}s`}`;
const TYPE = { internship: "Internship", fulltime: "Full-time", mixed: "Both", other: "Not linked to a hire" } as const;
const CHANNEL = { drive: "Drive", normal: "Normal", mixed: "Mixed" } as const;
const PAY_STATUS = { pending: "Pending", completed: "Paid" };
const SURPLUS_STATUS = { pending: "To decide", rolled_over: "Rolled over" };
const PRO_STATUS = { active: "Active", expiring: "Expiring", renewals: "Renewal due", expired: "Expired" };
const gstText = (g: { cgstMinor: number; sgstMinor: number; igstMinor: number }, cur: string) =>
  cur === "USD" ? "Export, no GST" : g.igstMinor ? `IGST ${m(g.igstMinor, cur)}` : g.cgstMinor ? `CGST+SGST ${m(g.cgstMinor + g.sgstMinor, cur)}` : NONE;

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
  { header: "Channel", cell: (r) => (r.channel ? CHANNEL[r.channel] : NONE) },
  { header: "Amount", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "Promo", cell: (r) => (r.promo?.codeLabel ? `${r.promo.codeLabel}${r.promo.discountMinor ? ` · −${m(r.promo.discountMinor, r.currency)}` : ""}` : NONE) },
  { header: "GST", numeric: true, cell: (r) => gstText(r.gst, r.currency) },
  { header: "Refunded", numeric: true, cell: (r) => (r.refundedMinor ? m(r.refundedMinor, r.currency) : NONE) },
  { header: "Invoice", cell: (r) => r.invoice?.number ?? NONE },
  { header: "Status", cell: (r) => (r.state === "paid" ? <StatusBadge tone="success" label="Paid" /> : <StatusBadge tone="warning" label="Pending" />) },
  { header: "Date", cell: (r) => formatDate(r.at) },
];
const SURPLUS: Column<SurplusRow>[] = [
  { header: "Company", cell: (r) => who(r.companyName, r.internName) },
  { header: "Month", cell: (r) => r.month },
  { header: "Hours paid / worked", numeric: true, cell: (r) => `${r.hoursPaid} / ${r.hoursWorked}` },
  { header: "Surplus", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "GST inside", numeric: true, cell: (r) => m(r.gstMinor, r.currency) },
  { header: "Status", cell: (r) => <StatusBadge tone={r.status === "pending" ? "warning" : "neutral"} label={SURPLUS_STATUS[r.status]} /> },
];
const REFUNDS: Column<EmployerRefundRow>[] = [
  { header: "Company", cell: (r) => who(r.companyName, `Order ${r.orderId}`) },
  { header: "Amount", numeric: true, cell: (r) => m(r.amountMinor, r.currency) },
  { header: "How", cell: (r) => (r.source === "manual" ? "Manual (NEFT / SWIFT)" : "Razorpay") },
  { header: "Reference", cell: (r) => r.reference ?? NONE },
  { header: "Reason", cell: (r) => r.reason ?? NONE },
  { header: "Date", cell: (r) => formatDate(r.at) },
];
type ProRow = Awaited<ReturnType<typeof loadEmployerPro>>["rows"][number];
const PRO: Column<ProRow>[] = [
  { header: "Company", cell: (r) => who(r.company, r.email) },
  { header: "Status", cell: (r) => (r.renewal ? <StatusBadge tone="warning" label="Renewal due" /> : r.active ? <StatusBadge tone="success" label="Active" /> : r.status === "expiring" ? <StatusBadge tone="warning" label="Expiring" /> : <StatusBadge tone="danger" label="Expired" />) },
  { header: "Ends", cell: (r) => formatDate(r.endsAt) },
  { header: "Days left", numeric: true, cell: (r) => (r.daysLeft ?? NONE) },
  { header: "Paid (no GST)", numeric: true, cell: (r) => (r.feeExGstMinor == null ? "Granted" : m(r.feeExGstMinor, r.currency ?? "INR")) },
  { header: "GST", numeric: true, cell: (r) => (r.gstMinor ? m(r.gstMinor, r.currency ?? "INR") : NONE) },
];
const COMPANIES: Column<CompanyRow>[] = [
  { header: "Company", cell: (r) => who(r.company, `${r.orders} ${r.orders === 1 ? "order" : "orders"}`) },
  { header: "Pays in", cell: (r) => r.currencies.join(" + ") || NONE },
  { header: "Paid", numeric: true, cell: (r) => both(r.paid) },
  { header: "Together (₹100 = $1)", numeric: true, cell: (r) => m(r.combinedMinor, "INR") },
  { header: "Refunded", numeric: true, cell: (r) => both(r.refunded) },
  { header: "Left on contracts", numeric: true, cell: (r) => both(r.dues) },
];

/** Employers: the Dashboard (no `view`), then hiring payments, timesheet surplus, refunds, Findtern Pro and per-company money, ₹ and $ kept apart. */
export default async function FinanceEmployersPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  // No view and no filter: the Dashboard (owner sketch, 4 Dec 2026), the section's landing page as on Intern. An older link
  // with filters but no view still opens the payments list it always did.
  if (!params.view && !["q", "status", "type", "channel", "currency", "company"].some((k) => params[k])) return <EmployerDashboard />;
  const view: View = (VIEWS.employers as readonly string[]).includes(params.view) ? (params.view as View) : "payments";
  const f = parseEmployerFilters(params);
  const req = parsePageRequest(params);
  const page = <T,>(rows: T[]) => rows.slice(req.offset, req.offset + req.perPage);
  const fail = (e: unknown) => (console.error("[finance/employers] load", e), null);
  const common = { section: "employers" as const, lead: employerLeadTabs(), view, views: VIEWS.employers.map((k) => ({ key: k })), params, page: req.page, perPage: req.perPage, work: WORK[view] };
  const currency = (c?: Record<string, number>): PillRow => pillRow("currency", "Currency", c);

  if (view === "surplus") {
    const r = await loadEmployerSurplus(f).catch(fail);
    return (
      <SectionView
        {...common}
        failed={!r}
        pills={[pillRow("status", "Status", r?.facets.status, SURPLUS_STATUS), currency(r?.facets.currency)]}
        stats={r ? [{ label: "To decide", value: both(r.summary.pending), sub: count(r.summary.counts.pending, "credit"), attention: r.summary.counts.pending > 0 }, { label: "Rolled over", value: both(r.summary.rolledOver), sub: count(r.summary.counts.rolledOver, "credit") }] : undefined}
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
        stats={r ? [{ label: "Refunded", value: both(r.summary.total), sub: count(r.summary.count, "refund") }, { label: "Companies", value: r.summary.companies.toLocaleString("en-IN") }] : undefined}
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
        stats={r ? [{ label: "Active", value: r.summary.active.toLocaleString("en-IN") }, { label: "Renewals due", value: r.summary.renewals.toLocaleString("en-IN"), attention: r.summary.renewals > 0 }, { label: "Expired", value: r.summary.expired.toLocaleString("en-IN") }, { label: "Paid (no GST)", value: both(r.summary.paid) }] : undefined}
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
        stats={r ? [{ label: "Companies", value: r.summary.companies.toLocaleString("en-IN") }, { label: "Paid", value: both(r.summary.paid), sub: `${m(r.summary.paidCombined.minor, "INR")} together at ₹100 = $1` }, { label: "Left on contracts", value: both(r.summary.dues), attention: r.summary.dues.inr + r.summary.dues.usd > 0 }] : undefined}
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
      stats={r ? [{ label: "Paid", value: both(r.summary.paid), sub: count(r.summary.counts.paid, "payment") }, { label: "Pending", value: both(r.summary.pending), sub: count(r.summary.counts.pending, "payment"), attention: r.summary.counts.pending > 0 }] : undefined}
      noun="payments"
      columns={PAYMENTS}
      rows={page(r?.rows ?? [])}
      total={r?.total ?? 0}
      rowKey={(x) => `${x.state}:${x.id}`}
    />
  );
}
