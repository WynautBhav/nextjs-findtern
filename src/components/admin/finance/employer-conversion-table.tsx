"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { documentHref } from "@/lib/admin/finance/documents";
import { CONVERSION_STATUS_LABEL, rateKind, type ConversionRow, type ConversionStatus } from "@/lib/admin/finance/employer-conversion";
import { feeRateLabel } from "@/lib/checkout";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
/** The brief's two states: Paid, or Pending while the fee is still to come; a declined or withdrawn offer owes nothing. */
const PAY: Record<ConversionStatus, { label: string; tone: StatusTone }> = {
  paid: { label: "Paid", tone: "success" },
  awaiting: { label: "Pending", tone: "warning" },
  unpaid_hire: { label: "Pending", tone: "danger" },
  offered: { label: "Pending", tone: "info" },
  closed: { label: "Not due", tone: "neutral" },
};
const KIND = { college: "College-associated", individual: "Individual", custom: "" } as const;
const STATUSES: ConversionStatus[] = ["awaiting", "unpaid_hire", "offered", "paid", "closed"];
type Filter = "all" | "pending" | "paid" | "closed";
const groupOf = (s: ConversionStatus): Filter => (s === "paid" || s === "closed" ? s : "pending");
const FILTERS: [Filter, string][] = [["all", "All"], ["pending", "Pending"], ["paid", "Paid"], ["closed", "Not due"]];

/** Billing › Employers › Full-time conversion: one row per conversion offer, its fee as checkout charges it, and its status. */
export function EmployerConversionTable({ rows }: { rows: ConversionRow[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: rows.length, pending: 0, paid: 0, closed: 0 };
    for (const r of rows) c[groupOf(r.status)] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => groupOf(r.status) === filter);

  const columns: SmartColumn<ConversionRow>[] = [
    {
      key: "company", header: "Company name", fixed: true, sortValue: (r) => r.company, csv: (r) => r.company,
      cell: (r) => <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className={cn("block max-w-[12rem] truncate font-medium underline-offset-2 hover:underline", FOCUS)} title={r.company}>{r.company}</Link>,
    },
    { key: "fpoc", header: "First POC", sortValue: (r) => r.fpoc, csv: (r) => r.fpoc ?? "", cell: (r) => (r.fpoc ? <span className="block max-w-[10rem] truncate" title={r.fpoc}>{r.fpoc}</span> : NONE) },
    {
      key: "candidate", header: "Candidate", sortValue: (r) => r.candidate, csv: (r) => r.candidate,
      cell: (r) =>
        r.internId ? (
          <ViewDocButton view={{ label: r.candidate, href: `/admin/interns/${encodeURIComponent(r.internId)}`, title: r.candidate }} className="block max-w-[10rem] truncate text-left whitespace-nowrap">
            <span className="block max-w-[10rem] truncate" title={r.candidate}>{r.candidate}</span>
          </ViewDocButton>
        ) : (
          <span className="block max-w-[10rem] truncate">{r.candidate}</span>
        ),
    },
    {
      key: "offer", header: "Offer", sortValue: (r) => r.role, csv: (r) => r.role,
      cell: (r) => (
        // The offer exactly as the company sees it on its own proposal page (read-only).
        <ViewDocButton
          view={{ label: "View offer", href: `/offer-preview/${encodeURIComponent(r.proposalId)}?as=employer`, title: `Offer ${r.company} sent to ${r.candidate}` }}
          className="group -m-1.5 block min-w-[8rem] max-w-[13rem] rounded-md p-1.5 text-left font-normal transition-colors hover:bg-[color:var(--admin-panel-2)] hover:no-underline motion-reduce:transition-none"
        >
          <span className="block truncate font-medium" title={r.role}>{r.role}</span>
          <span className="mt-0.5 block text-xs font-medium whitespace-nowrap underline-offset-4 group-hover:underline">View offer</span>
        </ViewDocButton>
      ),
    },
    { key: "ctc", header: "CTC", numeric: true, sortValue: (r) => r.ctcMinor, csv: (r) => (r.ctcMinor == null ? "" : `${r.currency} ${r.ctcMinor / 100}`), cell: (r) => (r.ctcMinor == null ? NONE : <span className="nums whitespace-nowrap">{m(r.ctcMinor, r.currency)}</span>) },
    {
      key: "rate", header: "Fee rate", numeric: true, sortValue: (r) => r.rate, csv: (r) => `${feeRateLabel(r.rate)} ${KIND[rateKind(r.rate)]}`.trim(),
      cell: (r) => (
        <span className="block whitespace-nowrap">
          <span className="nums font-medium">{feeRateLabel(r.rate)}</span>
          {KIND[rateKind(r.rate)] ? <span className="block text-xs text-text-subtle">{KIND[rateKind(r.rate)]}</span> : null}
        </span>
      ),
    },
    { key: "fee", header: "Conversion fee", numeric: true, sortValue: (r) => r.feeMinor, csv: (r) => `${r.currency} ${r.feeMinor / 100}`, cell: (r) => <span className="nums whitespace-nowrap">{m(r.feeMinor, r.currency)}</span> },
    { key: "promo", header: "Promo code", sortValue: (r) => r.promoCode, csv: (r) => r.promoCode ?? "", cell: (r) => (r.promoCode ? <span className="font-mono text-xs whitespace-nowrap">{r.promoCode}</span> : NONE) },
    { key: "discount", header: "Promo discount", numeric: true, sortValue: (r) => r.promoMinor, csv: (r) => `${r.currency} ${r.promoMinor / 100}`, cell: (r) => (r.promoMinor > 0 ? <span className="nums whitespace-nowrap text-success">−{m(r.promoMinor, r.currency)}</span> : NONE) },
    { key: "total", header: "Total amount", numeric: true, sortValue: (r) => r.totalMinor, csv: (r) => `${r.currency} ${r.totalMinor / 100}`, cell: (r) => <span className="nums whitespace-nowrap font-semibold">{formatMoney(r.totalMinor, r.currency)}</span> },
    {
      key: "status", header: "Payment status", sortValue: (r) => STATUSES.indexOf(r.status), csv: (r) => `${PAY[r.status].label} (${CONVERSION_STATUS_LABEL[r.status]})`,
      cell: (r) => (
        <span className="block whitespace-nowrap">
          <StatusBadge tone={PAY[r.status].tone} label={PAY[r.status].label} />
          {r.status !== "paid" && r.status !== "closed" ? <span className="mt-0.5 block text-xs text-text-subtle">{CONVERSION_STATUS_LABEL[r.status]}</span> : null}
        </span>
      ),
    },
    { key: "date", header: "Paid on", sortValue: (r) => r.paidAt, csv: (r) => (r.paidAt ? r.paidAt.slice(0, 10) : ""), cell: (r) => (r.paidAt ? <span className="nums whitespace-nowrap">{formatDate(r.paidAt)}</span> : NONE) },
    {
      key: "invoice", header: "Invoice number", sortValue: (r) => r.invoiceNumber, csv: (r) => r.invoiceNumber ?? "",
      cell: (r) =>
        r.orderRowId ? (
          <ViewDocButton view={{ label: r.invoiceNumber ?? "View invoice", href: documentHref("invoice", r.orderRowId, "employer"), title: `Invoice ${r.invoiceNumber ?? ""} · ${r.company}` }} className="nums whitespace-nowrap">
            {r.invoiceNumber ?? "View invoice"}
          </ViewDocButton>
        ) : (
          NONE
        ),
    },
  ];

  const pill = (key: Filter, label: string) => (
    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors touch:min-h-11", FOCUS, filter === key ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
      {label} <span className="nums text-text-subtle">{counts[key].toLocaleString("en-IN")}</span>
    </button>
  );

  return (
    <SmartTable
      columns={columns}
      rows={list}
      rowKey={(r) => r.proposalId}
      caption="Full-time conversion offers and fees"
      exportName="Employer full-time conversions"
      storageKey="emp-conversion-v2"
      pageSize={10}
      initialSort={[]}
      searchText={(r) => `${r.company} ${r.fpoc ?? ""} ${r.candidate} ${r.role} ${r.promoCode ?? ""} ${r.invoiceNumber ?? ""}`}
      searchPlaceholder="Search company, POC, candidate, invoice"
      empty={filter === "all" ? "No full-time conversion offers yet." : `No ${FILTERS.find(([k]) => k === filter)?.[1].toLowerCase()} conversions.`}
      toolbar={
        <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
          {FILTERS.map(([k, label]) => pill(k, label))}
        </div>
      }
    />
  );
}
