"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { documentHref } from "@/lib/admin/finance/documents";
import { CONVERSION_STATUS_LABEL, type ConversionRow, type ConversionStatus } from "@/lib/admin/finance/employer-conversion";
import { feeRateLabel } from "@/lib/checkout";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const TONE: Record<ConversionStatus, StatusTone> = { awaiting: "warning", unpaid_hire: "danger", offered: "info", paid: "success", closed: "neutral" };
const STATUSES: ConversionStatus[] = ["awaiting", "unpaid_hire", "offered", "paid", "closed"];
type Filter = "all" | ConversionStatus;

/** Billing › Employers › Full-time conversion: one row per conversion offer, its fee as checkout charges it, and its status. */
export function EmployerConversionTable({ rows }: { rows: ConversionRow[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const counts = useMemo(() => {
    const c = { all: rows.length } as Record<Filter, number>;
    for (const s of STATUSES) c[s] = 0;
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  const columns: SmartColumn<ConversionRow>[] = [
    {
      key: "company", header: "Company name", fixed: true, sortValue: (r) => r.company, csv: (r) => r.company,
      cell: (r) => <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className={cn("block max-w-[12rem] truncate font-medium underline-offset-2 hover:underline", FOCUS)} title={r.company}>{r.company}</Link>,
    },
    { key: "fpoc", header: "FPOC name", sortValue: (r) => r.fpoc, csv: (r) => r.fpoc ?? "", cell: (r) => (r.fpoc ? <span className="block max-w-[10rem] truncate">{r.fpoc}</span> : NONE) },
    {
      key: "offer", header: "Offer", sortValue: (r) => r.candidate, csv: (r) => `${r.role}: ${r.candidate}`,
      cell: (r) => (
        <div className="max-w-[13rem] min-w-0">
          <p className="truncate font-medium" title={r.role}>{r.role}</p>
          <p className="truncate text-xs" title={r.candidate}>{r.candidate}</p>
          <ViewDocButton view={{ label: "View offer", href: `/api/admin/proposals/${encodeURIComponent(r.proposalId)}/pdf?inline=1`, title: `Offer · ${r.candidate} · ${r.company}` }} className="whitespace-nowrap text-xs" />
        </div>
      ),
    },
    { key: "ctc", header: "Annual CTC", numeric: true, sortValue: (r) => r.ctcMinor, csv: (r) => (r.ctcMinor == null ? "" : `${r.currency} ${r.ctcMinor / 100}`), cell: (r) => (r.ctcMinor == null ? NONE : <span className="nums whitespace-nowrap">{m(r.ctcMinor, r.currency)}</span>) },
    { key: "rate", header: "Fee rate", numeric: true, sortValue: (r) => r.rate, csv: (r) => feeRateLabel(r.rate), cell: (r) => <span className="nums">{feeRateLabel(r.rate)}</span> },
    { key: "fee", header: "Conversion fee", numeric: true, sortValue: (r) => r.feeMinor, csv: (r) => `${r.currency} ${r.feeMinor / 100}`, cell: (r) => <span className="nums whitespace-nowrap font-medium">{m(r.feeMinor, r.currency)}</span> },
    { key: "status", header: "Status", sortValue: (r) => STATUSES.indexOf(r.status), csv: (r) => CONVERSION_STATUS_LABEL[r.status], cell: (r) => <StatusBadge tone={TONE[r.status]} label={CONVERSION_STATUS_LABEL[r.status]} /> },
    { key: "date", header: "Paid on", sortValue: (r) => r.paidAt, csv: (r) => (r.paidAt ? r.paidAt.slice(0, 10) : ""), cell: (r) => (r.paidAt ? <span className="nums whitespace-nowrap">{formatDate(r.paidAt)}</span> : NONE) },
    {
      key: "invoice", header: "Invoice", csv: () => "",
      cell: (r) => (r.orderRowId ? <ViewDocButton view={{ label: "View", href: documentHref("invoice", r.orderRowId, "employer"), title: `Invoice · ${r.company}` }} className="whitespace-nowrap" /> : NONE),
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
      storageKey="emp-conversion-v1"
      pageSize={10}
      initialSort={[]}
      searchText={(r) => `${r.company} ${r.fpoc ?? ""} ${r.candidate} ${r.role}`}
      searchPlaceholder="Search company, FPOC, candidate"
      empty={filter === "all" ? "No full-time conversion offers yet." : `Nothing ${CONVERSION_STATUS_LABEL[filter as ConversionStatus].toLowerCase()}.`}
      toolbar={
        <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
          {pill("all", "All")}
          {STATUSES.map((s) => pill(s, CONVERSION_STATUS_LABEL[s]))}
        </div>
      }
    />
  );
}
