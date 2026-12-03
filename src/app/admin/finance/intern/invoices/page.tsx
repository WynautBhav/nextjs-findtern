import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";

import { DataTable, type Column } from "@/components/admin/data-table";
import { DateRangeForm } from "@/components/admin/date-range-form";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { InvoiceColumnsMenu, InvoiceTotalRange } from "@/components/admin/finance/intern-invoices-controls";
import { NONE, StatStrip } from "@/components/admin/finance/section-view";
import { ViewDocButton } from "@/components/admin/finance/smart-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { NEW_TAB_ATTRS, NEW_TAB_HINT } from "@/components/ui/new-tab";
import { FILTERS } from "@/lib/admin/finance/contract";
import { documentHref } from "@/lib/admin/finance/documents";
import {
  activeInvoiceKeys, feeDate, filterInvoices, sortInvoices, INVOICE_HEADERS, invoiceMonthFinding, invoiceStats, OPTIONAL_INVOICE_KEYS, parseInvoiceCols, parseInvoiceFilters, type InvoiceKey, type InvoiceRow,
} from "@/lib/admin/finance/intern-invoices";
import { loadInternInvoiceRows } from "@/lib/admin/finance/intern-invoices-load";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Intern invoices · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { decimals: 2, zeroLabel: false });
const n = (x: number) => x.toLocaleString("en-IN");
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** One renderer per column; `Record<InvoiceKey, …>` fails to compile if a column has none, and the CSV reads the same key list. */
const CELL: Record<InvoiceKey, Omit<Column<InvoiceRow>, "header">> = {
  name: {
    cell: (r) => (
      <Link href={`/admin/interns/${r.internId}`} className={cn("block max-w-[14rem] truncate rounded-sm font-medium text-foreground underline-offset-4 hover:underline", FOCUS)}>
        {r.internName.trim() || "Unnamed"}
      </Link>
    ),
  },
  email: { cell: (r) => <span className="block max-w-[16rem] truncate text-text-subtle">{r.email}</span> },
  phone: { cell: (r) => (r.phone ? <span className="nums tabular-nums text-text-subtle">{r.phone}</span> : NONE) },
  date: { cell: (r) => <span className="whitespace-nowrap">{formatDate(feeDate(r))}</span> },
  promo: { cell: (r) => r.promo.codeLabel ?? NONE },
  college: { cell: (r) => r.collegeName ?? NONE },
  total: { numeric: true, cell: (r) => <span className="font-medium">{inr(r.amountMinor)}</span> },
  discount: { numeric: true, cell: (r) => inr(r.promo.discountMinor) },
  cgst: { numeric: true, cell: (r) => (r.gst.mode === "intra" ? inr(r.gst.cgstMinor + r.gst.sgstMinor) : NONE) },
  igst: { numeric: true, cell: (r) => (r.gst.mode === "inter" ? inr(r.gst.igstMinor) : NONE) },
  invoice: {
    cell: (r) => (
      <span className="inline-flex items-center gap-3">
      <ViewDocButton view={{ label: "View invoice", href: documentHref("invoice", r.id, "candidate"), title: `Invoice ${r.invoiceNumber} · ${r.internName.trim() || "Candidate"}` }} className="whitespace-nowrap" />
      <a
        href={documentHref("invoice", r.id, "candidate")}
        {...NEW_TAB_ATTRS}
        aria-label={`Download invoice ${r.invoiceNumber}${NEW_TAB_HINT}`}
        title="Download"
        className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-sm font-medium text-foreground underline-offset-4 hover:underline touch:min-h-11", FOCUS)}
      >
        <Download className="size-3.5" aria-hidden />
        <span className="sr-only">Download</span>
      </a>
      </span>
    ),
  },
};

/** Billing & payments › Intern › Invoices: every paid activation fee with its tax invoice, one plain list (owner sketch 3). */
export default async function InternInvoicesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const filters = parseInvoiceFilters(params);
  const cols = parseInvoiceCols(params.cols);
  const req = parsePageRequest(params);

  let all: InvoiceRow[] | null = null;
  try {
    all = await loadInternInvoiceRows();
  } catch (e) {
    console.error("[finance/intern/invoices] load failed", e);
  }

  const header = (
    <InternHeader tab="invoices" subtitle={all ? invoiceMonthFinding(all, new Date()) : undefined} />
  );
  if (!all) {
    return (
      <div className="container-page section-y space-y-[var(--admin-gap)]">
        {header}
        <Panel>
          <AdminLoadError what="the intern invoices" retryHref="/admin/finance/intern/invoices" />
        </Panel>
      </div>
    );
  }

  const rows = sortInvoices(filterInvoices(all, filters), params);
  const s = invoiceStats(rows);
  const pages = Math.max(1, Math.ceil(rows.length / req.perPage));
  const page = Math.min(req.page, pages);
  const columns: Column<InvoiceRow>[] = activeInvoiceKeys(cols).map((k) => ({ header: INVOICE_HEADERS[k], ...CELL[k], ...(k !== "invoice" ? { sort: k, firstDir: k === "name" || k === "email" || k === "promo" || k === "college" ? ("asc" as const) : ("desc" as const) } : {}) }));
  const exportParams = { ...params };
  delete exportParams.page;
  delete exportParams.per;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      {header}
      {/* Five figures, five equal cells: StatStrip lays out four from lg up, so the wrapper widens it to the five it was given. */}
      <div className="lg:[&>dl]:grid-cols-5">
        <StatStrip
          stats={[
            { label: "Invoices", value: n(s.count), sub: s.count === all.length ? undefined : `of ${n(all.length)}` },
            { label: "Total collected", value: inr(s.totalMinor), sub: "GST included" },
            { label: "Promo discount given", value: inr(s.promoMinor) },
            { label: "CGST+SGST", value: inr(s.cgstSgstMinor) },
            { label: "IGST", value: inr(s.igstMinor) },
          ]}
        />
      </div>
      <DataTable
        basePath="/admin/finance/intern/invoices"
        params={params}
        page={page}
        pages={pages}
        total={rows.length}
        perPage={req.perPage}
        rows={rows.slice((page - 1) * req.perPage, page * req.perPage)}
        rowKey={(r) => r.id}
        columns={columns}
        multiSort
        noun="invoices"
        caption="Intern invoices"
        density="compact"
        searchPlaceholder="Search name, email or promo"
        exportHref={`/api/admin/finance/intern/invoices/export${toQueryString(exportParams)}`}
        extraBefore={
          <>
            <DateRangeForm params={params} fromLabel="Paid from" toLabel="Paid to" />
            <InvoiceTotalRange />
          </>
        }
        filters={[
          { key: "promo", label: "Promo", allLabel: "All promo", options: [{ value: "with", label: "With a code" }, { value: "none", label: "No code" }] },
          { key: "gst", label: "GST type", allLabel: "All GST types", options: [{ value: "igst", label: "IGST" }, { value: "cgst", label: "CGST + SGST" }] },
          { key: "route", label: "Paid by", allLabel: "All fee types", options: Object.entries(FILTERS.route).map(([value, label]) => ({ value, label })) },
        ]}
        extraControls={<InvoiceColumnsMenu options={OPTIONAL_INVOICE_KEYS.map((k) => ({ key: k, label: INVOICE_HEADERS[k] }))} active={cols} />}
        empty={{ title: "No invoices here", body: filters.status === "pending" ? "A fee gets its invoice when it is paid, so none is pending here." : "No paid activation fee matches these filters." }}
      />
    </div>
  );
}
