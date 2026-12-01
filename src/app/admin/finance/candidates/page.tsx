import type { Metadata } from "next";

import { NONE, pillRow, SectionView, type WorkLink } from "@/components/admin/finance/section-view";
import { StatusBadge } from "@/components/admin/status-badge";
import type { Column } from "@/components/admin/data-table";
import { VIEWS } from "@/lib/admin/finance/contract";
import { parseCandidateFilters, type BonusViewRow, type FeeRow, type GuaranteeViewRow, type PayoutRow, type RefundViewRow, type ViewResult } from "@/lib/admin/finance/candidates";
import { candidateSummary, loadCandidateBonuses, loadCandidateFees, loadCandidateGuarantee, loadCandidatePayouts, loadCandidateRefunds } from "@/lib/admin/finance/candidates-load";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Candidates · Finance · Admin" };
export const dynamic = "force-dynamic";

type View = (typeof VIEWS.candidates)[number];
const inr = (m: number) => formatMoney(m, "INR", { zeroLabel: false });
const STATUS = { pending: "Pending", due: "Due now", completed: "Completed" };
const ROUTE_LABEL = { full: "Full fee", promo: "Promo code", college: "College code" } as const;
const who = (name: string, sub: string | null | undefined) => (
  <span className="block min-w-0">
    <span className="block truncate text-sm font-medium text-foreground">{name}</span>
    {sub ? <span className="block truncate text-xs text-text-subtle">{sub}</span> : null}
  </span>
);
const TONE = { completed: "success", due: "warning", pending: "neutral" } as const;
const state = (s: string | null) =>
  s ? <StatusBadge tone={(TONE as Record<string, "success" | "warning" | "neutral">)[s] ?? "neutral"} label={(STATUS as Record<string, string>)[s] ?? s} /> : <StatusBadge tone="neutral" dot={false} label="Not eligible" />;

const WORK: Record<View, WorkLink[]> = {
  fees: [{ label: "Intern invoices", href: "/admin/intern-invoices" }],
  payouts: [{ label: "Mark payouts paid", href: "/admin/payouts" }],
  bonuses: [{ label: "Pay completion bonuses", href: "/admin/payouts?tab=bonuses" }],
  guarantee: [{ label: "Refund a guarantee", href: "/admin/refunds?tab=guarantee" }],
  refunds: [{ label: "Student refunds", href: "/admin/refunds" }],
};

const FEES: Column<FeeRow>[] = [
  { header: "Student", cell: (r) => who(r.internName, r.email) },
  { header: "Route", cell: (r) => (r.route ? ROUTE_LABEL[r.route] : "Not settled") },
  { header: "Code / college", cell: (r) => r.promo?.codeLabel ?? r.collegeName ?? NONE },
  { header: "Discount", numeric: true, cell: (r) => (r.promo?.discountMinor ? `${inr(r.promo.discountMinor)}${r.promo.discountPercent != null ? ` (${Math.round(r.promo.discountPercent)}%)` : ""}` : NONE) },
  { header: "Paid (with GST)", numeric: true, cell: (r) => inr(r.amountMinor) },
  { header: "GST", numeric: true, cell: (r) => (r.gst.igstMinor ? `IGST ${inr(r.gst.igstMinor)}` : r.gst.cgstMinor ? `CGST+SGST ${inr(r.gst.cgstMinor + r.gst.sgstMinor)}` : NONE) },
  { header: "Invoice", cell: (r) => r.invoiceNumber ?? NONE },
  { header: "Status", cell: (r) => state(r.status) },
  { header: "Date", cell: (r) => formatDate(r.paidAt ?? r.createdAt) },
];
const PAYOUTS: Column<PayoutRow>[] = [
  { header: "Intern", cell: (r) => who(r.internName, r.companyName) },
  { header: "Project", cell: (r) => r.projectName ?? NONE },
  { header: "Amount", numeric: true, cell: (r) => inr(r.amountMinor) },
  { header: "Reference", cell: (r) => r.referenceId ?? NONE },
  { header: "Status", cell: (r) => state(r.status) },
  { header: "Due / paid", cell: (r) => formatDate(r.paidAt ?? r.scheduledFor ?? r.createdAt) },
];
const BONUSES: Column<BonusViewRow>[] = [
  { header: "Intern", cell: (r) => who(r.internName, r.companyName) },
  { header: "Band", cell: (r) => r.bandLabel ?? NONE },
  { header: "Bonus", numeric: true, cell: (r) => `${inr(r.amountMinor)}${r.estimated ? " (estimate)" : ""}` },
  { header: "Completed", cell: (r) => formatDate(r.completedAt) },
  { header: "Reference", cell: (r) => r.referenceId ?? NONE },
  { header: "Status", cell: (r) => state(r.status) },
];
const GUARANTEE: Column<GuaranteeViewRow>[] = [
  { header: "Student", cell: (r) => who(r.internName, r.email) },
  { header: "Paid", numeric: true, cell: (r) => inr(r.paidMinor) },
  { header: "Refundable", numeric: true, cell: (r) => inr(r.refundableMinor) },
  { header: "Eligible on", cell: (r) => formatDate(r.eligibleOn) },
  { header: "Where it stands", cell: (r) => <span className="text-sm text-text-subtle">{r.text}</span> },
  { header: "Status", cell: (r) => state(r.status) },
];
const REFUNDS: Column<RefundViewRow>[] = [
  { header: "Student", cell: (r) => who(r.internName, r.email) },
  { header: "Amount", numeric: true, cell: (r) => inr(r.amountMinor) },
  { header: "Reason", cell: (r) => r.reason ?? NONE },
  { header: "Gateway refund", cell: (r) => r.gatewayRefundId ?? NONE },
  { header: "Status", cell: (r) => state(r.status) },
  { header: "Date", cell: (r) => formatDate(r.createdAt) },
];

/** Candidates: everything money for students and interns, ₹ only. Each view is a list the overview can link into. */
export default async function FinanceCandidatesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view: View = (VIEWS.candidates as readonly string[]).includes(params.view) ? (params.view as View) : "fees";
  const f = parseCandidateFilters(params);
  const req = parsePageRequest(params);
  const slice = { offset: req.offset, perPage: req.perPage };

  const [summary, result] = await Promise.all([
    candidateSummary().catch((e) => (console.error("[finance/candidates] summary", e), null)),
    (async (): Promise<ViewResult<unknown> | null> => {
      try {
        if (view === "payouts") return await loadCandidatePayouts(f, slice);
        if (view === "bonuses") return await loadCandidateBonuses(f, slice);
        if (view === "guarantee") return await loadCandidateGuarantee(f, slice);
        if (view === "refunds") return await loadCandidateRefunds(f, slice);
        return await loadCandidateFees(f, slice);
      } catch (e) {
        console.error("[finance/candidates] load", e);
        return null;
      }
    })(),
  ]);

  const s = result?.summary;
  const pills = [
    ...(view === "fees" ? [pillRow("route", "Paid by", s?.pills.route)] : []),
    pillRow("status", "Status", s?.pills.status, STATUS),
  ];
  const stats = s
    ? [
        { label: "In this list", value: result!.total.toLocaleString("en-IN"), sub: `of ${s.all.toLocaleString("en-IN")}` },
        { label: "Completed", value: inr(s.completedMinor) },
        { label: "Still to move", value: inr(s.pendingMinor), attention: s.pendingMinor > 0 },
      ]
    : undefined;
  const common = {
    section: "candidates" as const,
    view,
    views: VIEWS.candidates.map((k) => ({ key: k, count: summary?.counts[k] })),
    params,
    pills,
    stats,
    total: result?.total ?? 0,
    page: req.page,
    perPage: req.perPage,
    work: WORK[view],
    failed: !result,
  };
  const rows = result?.rows ?? [];

  if (view === "payouts") return <SectionView {...common} noun="payouts" columns={PAYOUTS} rows={rows as PayoutRow[]} rowKey={(r) => r.id} />;
  if (view === "bonuses") return <SectionView {...common} noun="bonuses" columns={BONUSES} rows={rows as BonusViewRow[]} rowKey={(r) => r.proposalId} />;
  if (view === "guarantee") return <SectionView {...common} noun="students" columns={GUARANTEE} rows={rows as GuaranteeViewRow[]} rowKey={(r) => r.internId} />;
  if (view === "refunds") return <SectionView {...common} noun="refunds" columns={REFUNDS} rows={rows as RefundViewRow[]} rowKey={(r) => r.id} />;
  return <SectionView {...common} noun="fees" columns={FEES} rows={rows as FeeRow[]} rowKey={(r) => r.id} />;
}
