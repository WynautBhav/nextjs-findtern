"use client";

import { useMemo, useState } from "react";
import { Download } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";

import { StatusBadge } from "@/components/admin/status-badge";
import { MonthSegments } from "@/components/admin/finance/month-segments";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { NEW_TAB_ATTRS, NEW_TAB_HINT } from "@/components/ui/new-tab";
import {
  CATEGORY_LABEL,
  CHANNEL_LABEL,
  cycleSpan,
  filterInvoices,
  INVOICE_CATEGORIES,
  INVOICE_COLUMNS,
  INVOICE_VALUE,
  invoiceDocHref,
  invoiceFacets,
  NO_FILTERS,
  type EmployerInvoiceRow,
  type InvoiceColumnKey,
  type InvoiceFilters,
} from "@/lib/admin/finance/employer-invoices";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const DATE = "h-9 rounded-md border border-ink-300 bg-transparent px-2 text-sm nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
/** The grey dash of `NONE` in section-view.tsx (same markup; that module is server-side). */
const NONE = (
  <span className="text-text-subtle">
    <span aria-hidden>—</span>
    <span className="sr-only">None</span>
  </span>
);
const money = (minor: number, currency: string) => formatMoney(minor, currency, { zeroLabel: false, decimals: 2 });
const text = (v: string) => (v ? v : NONE);

/** "Month 2 of 6" with one segment per month under it; "Mixed months" stays text only. */
function CycleCell({ cycle }: { cycle: string }) {
  const span = cycleSpan(cycle);
  return (
    <div className="min-w-max">
      <span className="nums block whitespace-nowrap">{cycle}</span>
      {span ? <MonthSegments {...span} className="mt-1.5" /> : null}
    </div>
  );
}

type Cell = Pick<SmartColumn<EmployerInvoiceRow>, "cell" | "sortValue" | "numeric">;
const amountIn = (c: (typeof INVOICE_CATEGORIES)[number]): Cell => ({
  numeric: true,
  cell: (r) => (r.category === c ? money(r.grossMinor, r.currency) : NONE),
  sortValue: (r) => (r.category === c ? r.grossMinor : null),
});

/** How each column draws and sorts; the headers, the order and the CSV come from INVOICE_COLUMNS, shared with the test. */
const CELLS: Record<InvoiceColumnKey, Cell> = {
  company: { cell: (r) => <span className="font-medium">{r.company}</span>, sortValue: (r) => r.company.toLowerCase() },
  fpoc: { cell: (r) => text(r.fpoc), sortValue: (r) => r.fpoc.toLowerCase() },
  phone: { cell: (r) => (r.phone ? <span className="nums whitespace-nowrap">{r.phone}</span> : NONE) },
  email: { cell: (r) => text(r.email), sortValue: (r) => r.email.toLowerCase() },
  promo: { cell: (r) => text(r.promoCode ?? ""), sortValue: (r) => r.promoCode?.toLowerCase() ?? null },
  category: { cell: (r) => <span className="whitespace-nowrap">{CATEGORY_LABEL[r.category]}</span>, sortValue: (r) => INVOICE_CATEGORIES.indexOf(r.category) },
  cycle: { cell: (r) => (r.cycle ? <CycleCell cycle={r.cycle} /> : NONE), sortValue: (r) => r.cycle },
  hiring_fee: amountIn("hiring_fee"),
  hiring_fee_stipend: amountIn("hiring_fee_stipend"),
  stipend: amountIn("stipend"),
  ft_conversion: amountIn("ft_conversion"),
  pro: amountIn("pro"),
  payroll: amountIn("payroll"),
  discount: { numeric: true, cell: (r) => (r.discountMinor ? money(r.discountMinor, r.currency) : NONE), sortValue: (r) => r.discountMinor || null },
  total: { numeric: true, cell: (r) => <span className="font-medium">{money(r.totalMinor, r.currency)}</span>, sortValue: (r) => r.totalMinor },
  currency: { cell: (r) => r.currency, sortValue: (r) => r.currency },
  gstType: { cell: (r) => <span className="whitespace-nowrap">{text(r.gstType ?? "")}</span>, sortValue: (r) => r.gstType },
  gstAmount: { numeric: true, cell: (r) => (r.gstMinor ? money(r.gstMinor, r.currency) : NONE), sortValue: (r) => r.gstMinor },
  number: { cell: (r) => (r.number ? <span className="nums whitespace-nowrap">{r.number}</span> : NONE), sortValue: (r) => r.number },
  doc: {
    cell: (r) => {
      const href = invoiceDocHref(r);
      if (!href) return NONE;
      return (
        <span className="inline-flex items-center gap-3">
          <ViewDocButton view={{ label: "View", href, title: `Invoice ${r.number} · ${r.company}` }} className="whitespace-nowrap" />
          <a
            href={href}
            {...NEW_TAB_ATTRS}
            aria-label={`Download invoice ${r.number}${NEW_TAB_HINT}`}
            title="Download"
            className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-sm font-medium text-foreground underline-offset-4 hover:underline touch:min-h-11", FOCUS)}
          >
            <Download className="size-3.5" aria-hidden />
            <span className="sr-only">Download</span>
          </a>
        </span>
      );
    },
  },
  date: { cell: (r) => (r.at ? <span className="nums whitespace-nowrap">{formatDate(r.at)}</span> : NONE), sortValue: (r) => r.at },
  channel: { cell: (r) => (r.channel ? <span className="whitespace-nowrap">{CHANNEL_LABEL[r.channel]}</span> : NONE), sortValue: (r) => r.channel },
  status: { cell: (r) => (r.state === "paid" ? <StatusBadge tone="success" label="Paid" /> : <StatusBadge tone="warning" label="Pending" />), sortValue: (r) => r.state },
};

/** Every column of the owner's sketch is shown (none hidden by default), so the CSV, which follows what is shown, is the sketch too. */
const COLUMNS: SmartColumn<EmployerInvoiceRow>[] = INVOICE_COLUMNS.map((c) => ({
  key: c.key,
  header: c.header,
  ...CELLS[c.key],
  csv: INVOICE_VALUE[c.key],
  fixed: c.key === "company",
}));

const GROUPS: { key: "category" | "channel" | "status" | "currency"; label: string; options: { value: string; label: string }[] }[] = [
  { key: "category", label: "Category", options: INVOICE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] })) },
  { key: "channel", label: "Channel", options: [{ value: "drive", label: "Drive" }, { value: "normal", label: "Normal" }] },
  { key: "status", label: "Status", options: [{ value: "paid", label: "Paid" }, { value: "pending", label: "Pending" }] },
  { key: "currency", label: "Currency", options: [{ value: "INR", label: "INR" }, { value: "USD", label: "USD" }] },
];

/** Billing › Employers › Invoices: one row per employer invoice (paid, and accepted offers waiting on payment), filters on top. */
export function EmployerInvoicesTable({ rows }: { rows: EmployerInvoiceRow[] }) {
  const [f, setF] = useState<InvoiceFilters>(NO_FILTERS);
  const shown = useMemo(() => filterInvoices(rows, f), [rows, f]);
  const facets = useMemo(() => invoiceFacets(rows, f), [rows, f]);
  const pick = (key: keyof InvoiceFilters, value: string) => setF((prev) => ({ ...prev, [key]: value }) as InvoiceFilters);

  return (
    <SmartTable
      caption="Employer invoices"
      columns={COLUMNS}
      rows={shown}
      rowKey={(r) => r.key}
      storageKey="employer-invoices"
      pageSize={10}
      exportName="employer-invoices"
      searchText={(r) => INVOICE_COLUMNS.filter((c) => c.key !== "doc").map((c) => INVOICE_VALUE[c.key](r)).join(" ")}
      searchPlaceholder="Search company, contact, invoice"
      empty="No employer invoices match."
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Invoice date" className="inline-flex flex-wrap items-center gap-2 text-sm">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">From</span>
              <DateInput value={f.from} max={f.to || undefined} onChange={(e) => pick("from", e.target.value)} aria-label="Invoice date from" className={DATE} />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">To</span>
              <DateInput value={f.to} min={f.from || undefined} onChange={(e) => pick("to", e.target.value)} aria-label="Invoice date to" className={DATE} />
            </label>
            {f.from || f.to ? (
              <button type="button" onClick={() => setF((prev) => ({ ...prev, from: "", to: "" }))} className={cn("min-h-8 rounded px-2 text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
                Clear dates
              </button>
            ) : null}
          </div>
          {GROUPS.map((g) => {
            const pill = (value: string, label: string) => (
              <button
                key={value || "all"}
                type="button"
                aria-pressed={f[g.key] === value}
                onClick={() => pick(g.key, value)}
                className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors motion-reduce:transition-none touch:min-h-11", FOCUS, f[g.key] === value ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}
              >
                {label}
                <span className="nums ml-1.5 text-xs text-text-subtle">{facets[g.key][value || "all"]}</span>
              </button>
            );
            return (
              <div key={g.key} role="group" aria-label={g.label} className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
                {pill("", "All")}
                {g.options.map((o) => pill(o.value, o.label))}
              </div>
            );
          })}
        </div>
      }
    />
  );
}
