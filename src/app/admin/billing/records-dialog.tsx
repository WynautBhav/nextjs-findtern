"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, Loader2, Pencil, Search } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { StatusBadge } from "@/components/admin/status-badge";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoneyTotal, type CurrencyView } from "@/lib/admin/billing/currency";
import type { BillingRecord, BillingTab, InvoiceLink, ManualStipend, RecordsPage } from "@/lib/admin/billing/types";
import { csrfFetch } from "@/lib/client-fetch";
import type { CsvColumn } from "@/lib/admin/csv";
import { formatDate } from "@/lib/format";

const PER = 10;
const LINK_BTN =
  "apple-spring inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-foreground hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 touch:min-h-11";

/** The records behind a KPI, a slice or a source: searchable, paged, each line able to open its invoice. */
export function RecordsDialog({
  tab,
  view,
  fallbackTitle,
  inr,
  mayEdit,
  onClose,
  onInvoice,
  onEdit,
  onLog,
}: {
  tab: BillingTab;
  view: string;
  fallbackTitle: string;
  inr: CurrencyView;
  mayEdit: boolean;
  onClose: () => void;
  onInvoice: (link: Extract<InvoiceLink, { kind: string }>, label: string) => void;
  onEdit: (entry: ManualStipend) => void;
  onLog?: () => void;
}) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<RecordsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const first = useRef(true);

  // Search waits for a pause in typing, and a new search starts on page 1.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      setPage(1);
      setQuery(q);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ tab, view, q: query, page: String(page), per: String(PER) });
    csrfFetch(`/api/admin/billing/records?${params}`)
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as RecordsPage & { error?: string };
        if (!live) return;
        if (res.ok) {
          setData(body);
          setError(null);
        } else setError(body.error ?? "The list could not be loaded.");
      })
      .catch(() => live && setError("The list could not be loaded. Check your connection and try again."));
    return () => {
      live = false;
    };
  }, [tab, view, query, page, attempt]);

  const title = data?.title ?? fallbackTitle;
  const rows = data?.rows ?? [];
  // A list whose rows carry extra columns (College: seats and codes) shows them, and its amount is what the college paid.
  const cellLabels = rows[0]?.cells?.map((c) => c.label) ?? [];
  // The rows on screen (this page of the search), with the same columns the table shows.
  const csvColumns: CsvColumn<BillingRecord>[] = [
    { header: "Who", value: (r) => r.title },
    { header: "Email / detail", value: (r) => r.subtitle },
    { header: "Phone", value: (r) => (r.phone === undefined ? "" : (r.phone ?? "No phone")) },
    { header: "Type", value: (r) => r.tag },
    { header: "Date", value: (r) => formatDate(r.at) },
    { header: "Status", value: (r) => r.status },
    ...cellLabels.map((label) => ({ header: label, value: (r: BillingRecord) => r.cells?.find((c) => c.label === label)?.value ?? "" })),
    { header: cellLabels.length ? "Paid to Findtern" : "Amount", value: (r) => (r.money ? formatMoneyTotal(r.money, inr) : "") },
    { header: "Reference", value: (r) => r.note },
    { header: "Audit", value: (r) => r.audit ?? "" },
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[calc(100%-1rem)] gap-4 p-4 sm:max-w-5xl sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 pr-10">
          <div className="min-w-0">
            <DialogTitle className="text-xl">{title}</DialogTitle>
            <DialogDescription className="mt-1.5">{data ? `${data.total.toLocaleString("en-IN")} ${data.total === 1 ? "record" : "records"}${query ? " match your search" : ""}` : "Loading"}</DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DialogExport name={title} rows={rows} columns={csvColumns} />
            {onLog ? (
              <button type="button" onClick={onLog} className={buttonClass({ variant: "outline", size: "md" })}>
                Log a stipend payment
              </button>
            ) : null}
          </div>
        </div>

        <label className="relative block">
          <span className="sr-only">Search these records</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, email, ID, reference or invoice"
            className="h-10 w-full rounded-full border border-ink-300 bg-transparent pl-9 pr-4 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm touch:h-11"
          />
        </label>

        {error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
            {error}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className={buttonClass({ variant: "outline", size: "sm" })}>
              Try again
            </button>
          </div>
        ) : !data ? (
          <p role="status" className="flex items-center gap-2 py-16 text-sm text-text-subtle">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the records
          </p>
        ) : rows.length === 0 ? (
          <p className="py-16 text-center text-sm text-text-subtle">{query ? "Nothing matches that search." : "No records here yet."}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="text-left text-xs text-text-subtle">
                <TableHead>Who</TableHead>
                <TableHead className="hidden md:table-cell">Type</TableHead>
                <TableHead className="hidden md:table-cell">Date</TableHead>
                <TableHead className="hidden sm:table-cell">Status</TableHead>
                {cellLabels.map((label) => (
                  <TableHead key={label} className="hidden text-right lg:table-cell">{label}</TableHead>
                ))}
                <TableHead className="text-right">{cellLabels.length ? "Paid to Findtern" : "Amount"}</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <Row key={r.id} r={r} inr={inr} mayEdit={mayEdit} onInvoice={onInvoice} onEdit={onEdit} />
              ))}
            </TableBody>
          </Table>
        )}

        {data && data.pages > 1 ? (
          <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-sm">
            <span className="nums text-text-subtle">
              Page {data.page} of {data.pages}
            </span>
            <span className="flex gap-2">
              <button type="button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)} className={buttonClass({ variant: "outline", size: "sm" })}>
                <ChevronLeft className="size-4" aria-hidden /> Previous
              </button>
              <button type="button" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)} className={buttonClass({ variant: "outline", size: "sm" })}>
                Next <ChevronRight className="size-4" aria-hidden />
              </button>
            </span>
          </nav>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Row({ r, inr, mayEdit, onInvoice, onEdit }: { r: BillingRecord; inr: CurrencyView; mayEdit: boolean; onInvoice: (l: Extract<InvoiceLink, { kind: string }>, label: string) => void; onEdit: (e: ManualStipend) => void }) {
  const link = r.invoice && "kind" in r.invoice ? r.invoice : null;
  const reason = r.invoice && "reason" in r.invoice ? r.invoice.reason : null;
  return (
    <TableRow className="align-top">
      <TableCell className="min-w-0 max-w-[16rem] whitespace-normal">
        <p className="break-words font-medium text-foreground">{r.title}</p>
        <p className="break-all text-xs text-text-subtle">{r.subtitle}</p>
        {r.phone !== undefined ? <p className="text-xs text-text-subtle">{r.phone ?? "No phone"}</p> : null}
        <p className="mt-0.5 text-xs text-text-subtle md:hidden">
          {r.tag}
          {r.at ? ` · ${formatDate(r.at)}` : ""}
        </p>
        {r.cells ? <p className="nums mt-1 text-xs text-text-subtle lg:hidden">{r.cells.map((c) => `${c.label} ${c.value}`).join(" · ")}</p> : null}
        {r.status ? <StatusBadge value={r.status} className="mt-1.5 sm:hidden" /> : null}
        {r.note ? <p className="mt-0.5 hidden break-all text-xs text-text-subtle sm:block">{r.note}</p> : null}
        {r.audit ? <p className="nums mt-0.5 break-words text-xs text-text-subtle">{r.audit}</p> : null}
      </TableCell>
      <TableCell className="hidden whitespace-normal text-sm md:table-cell">{r.tag}</TableCell>
      <TableCell className="nums hidden whitespace-nowrap text-sm md:table-cell">{formatDate(r.at)}</TableCell>
      <TableCell className="hidden sm:table-cell">{r.status ? <StatusBadge value={r.status} /> : null}</TableCell>
      {r.cells?.map((c) => (
        <TableCell key={c.label} className="nums hidden whitespace-nowrap text-right text-sm lg:table-cell">{c.value}</TableCell>
      ))}
      <TableCell className="nums whitespace-nowrap text-right font-semibold">{r.money ? formatMoneyTotal(r.money, inr) : <span className="font-normal text-text-subtle">-</span>}</TableCell>
      <TableCell className="whitespace-nowrap text-right">
        <span className="inline-flex flex-wrap items-center justify-end gap-1">
          {r.manual && mayEdit ? (
            <button type="button" onClick={() => onEdit(r.manual as ManualStipend)} className={LINK_BTN}>
              <Pencil className="size-3.5" aria-hidden /> Edit
            </button>
          ) : null}
          {link ? (
            <button type="button" onClick={() => onInvoice(link, `${r.title}`)} className={LINK_BTN}>
              <FileText className="size-3.5" aria-hidden /> {link.kind === "payout" ? "Advice" : "Invoice"}
            </button>
          ) : reason ? (
            <span className="max-w-40 whitespace-normal text-xs text-text-subtle">{reason}</span>
          ) : null}
        </span>
      </TableCell>
    </TableRow>
  );
}
