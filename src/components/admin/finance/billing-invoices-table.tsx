"use client";

import { useMemo, useState } from "react";
import { Download, Eye, Loader2, Send } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";
import { StatusBadge } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { useToast } from "@/components/app/toast";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NEW_TAB_ATTRS, NEW_TAB_HINT } from "@/components/ui/new-tab";
import {
  BILLING_CATEGORIES,
  BILLING_CATEGORY_LABEL,
  billingCounts,
  filterBilling,
  NO_BILLING_FILTER,
  type BillingFilter,
  type BillingInvoiceRow,
} from "@/lib/admin/finance/billing-invoices";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const DATE = "h-9 rounded-md border border-ink-300 bg-transparent px-2 text-sm nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
const ICON_BTN = cn("inline-flex size-8 items-center justify-center rounded-md text-foreground transition-colors hover:bg-[color:var(--admin-panel-2)] disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none touch:size-11", FOCUS);
const money = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false, decimals: 2 }) || formatMoney(0, cur);
const n = (v: number) => v.toLocaleString("en-IN");
const PARTY_LABEL = { employer: "Employer", candidate: "Candidate", college: "College" } as const;
const STATUS_TEXT: Record<string, string> = { paid: "Paid", pending: "Pending", refunded: "Refunded", partially_refunded: "Part refunded" };

/** One group of filter pills; each count is the length of the list it opens. */
function Pills<K extends string>({ label, value, options, counts, onPick }: { label: string; value: K; options: readonly (readonly [K, string])[]; counts: Record<string, number>; onPick: (k: K) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
      {options.map(([k, text]) => (
        <button key={k || "all"} type="button" aria-pressed={value === k} onClick={() => onPick(k)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors motion-reduce:transition-none touch:min-h-11", FOCUS, value === k ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
          {text}
          <span className="nums ml-1.5 text-xs text-text-subtle">{n(counts[k] ?? 0)}</span>
        </button>
      ))}
    </div>
  );
}

function SendDialog({ row, onClose }: { row: BillingInvoiceRow; onClose: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function send() {
    setBusy(true);
    setResult(null);
    try {
      const res = await csrfFetch("/api/admin/finance/invoices/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(row.doc) });
      const body = (await res.json().catch(() => ({}))) as { error?: string; to?: string; logged?: boolean };
      if (res.ok) {
        toast.show(body.logged ? { title: `Invoice ${row.number} logged, not emailed`, body: `Mail is in log mode on this site (would go to ${body.to}).`, tone: "neutral" } : { title: `Invoice ${row.number} sent`, body: `To ${row.to} at ${body.to}.`, tone: "success" });
        setBusy(false);
        onClose();
        return;
      }
      setResult({ ok: false, text: body.error ?? "Could not send. Try again." });
    } catch {
      setResult({ ok: false, text: "Could not send. Check the connection and try again." });
    }
    setBusy(false);
  }
  return (
    <Dialog open onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send invoice {row.number}?</DialogTitle>
          <DialogDescription>
            The invoice goes as an attachment to {row.to} at <span className="font-medium text-foreground">{row.toEmail}</span>, the address on file.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-text-subtle">Category</dt>
          <dd>{BILLING_CATEGORY_LABEL[row.category]}</dd>
          <dt className="text-text-subtle">Total</dt>
          <dd className="nums">{money(row.totalMinor, row.currency)}</dd>
        </dl>
        <p aria-live="polite" className={cn("text-sm empty:hidden", result?.ok ? "text-success" : "text-danger")}>
          {result?.text}
        </p>
        <DialogFooter>
          {result?.ok ? (
            <button type="button" onClick={onClose} className={buttonClass({ variant: "primary", size: "sm" })}>
              Done
            </button>
          ) : (
            <>
              <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "light", size: "sm" })}>
                Cancel
              </button>
              <button type="button" onClick={send} disabled={busy} className={buttonClass({ variant: "primary", size: "sm" })}>
                {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Send aria-hidden className="size-4" />}
                Send invoice
              </button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Invoices & billing (owner notebook, 5 Dec 2026): every issued invoice with the notebook's columns in its order, the
 * category filter first, and per row: view, download, Send invoice (to the "invoice to" address).
 */
export function BillingInvoicesTable({ rows, canSend }: { rows: BillingInvoiceRow[]; canSend: boolean }) {
  const [f, setF] = useState<BillingFilter>(NO_BILLING_FILTER);
  const [sending, setSending] = useState<BillingInvoiceRow | null>(null);
  const shown = useMemo(() => filterBilling(rows, f), [rows, f]);
  const counts = useMemo(() => billingCounts(rows, f), [rows, f]);
  const pick = <K extends keyof BillingFilter>(k: K, v: BillingFilter[K]) => setF((p) => ({ ...p, [k]: v }));

  const columns: SmartColumn<BillingInvoiceRow>[] = [
    { key: "number", header: "Invoice no.", fixed: true, sortValue: (r) => r.number, csv: (r) => r.number, cell: (r) => <span className="nums whitespace-nowrap font-medium">{r.number}</span> },
    { key: "date", header: "Date", fixed: true, sortValue: (r) => r.date, csv: (r) => (r.date ? r.date.slice(0, 10) : ""), cell: (r) => <span className="nums whitespace-nowrap">{r.date ? formatDate(r.date) : "—"}</span> },
    {
      key: "to", header: "Invoice to", fixed: true, sortValue: (r) => r.to, csv: (r) => `${r.to} (${PARTY_LABEL[r.party]})`,
      cell: (r) => (
        <div className="min-w-[6rem] max-w-[7.5rem]" title={r.toEmail ? `${r.to} · ${r.toEmail}` : `${r.to} · no email on file`}>
          <span className="line-clamp-2 font-medium leading-snug">{r.to}</span>
          <span className="block text-xs text-text-subtle">{PARTY_LABEL[r.party]}{r.toEmail ? "" : " · no email"}</span>
        </div>
      ),
    },
    { key: "total", header: "Total", fixed: true, numeric: true, sortValue: (r) => r.totalMinor, csv: (r) => r.totalMinor / 100, cell: (r) => <span className="nums whitespace-nowrap font-medium">{money(r.totalMinor, r.currency)}</span> },
    { key: "currency", header: "Currency", fixed: true, csv: (r) => r.currency, cell: (r) => <span className="font-mono text-sm">{r.currency}</span> },
    // The tax charged, as an amount on every row (0.00 when the invoice charged none of that kind).
    { key: "cgst", header: "CGST+SGST", fixed: true, numeric: true, sortValue: (r) => r.cgstSgstMinor, csv: (r) => r.cgstSgstMinor / 100, cell: (r) => <span className={cn("nums whitespace-nowrap", !r.cgstSgstMinor && "text-text-subtle")}>{money(r.cgstSgstMinor, r.currency)}</span> },
    { key: "igst", header: "IGST", fixed: true, numeric: true, sortValue: (r) => r.igstMinor, csv: (r) => r.igstMinor / 100, cell: (r) => <span className={cn("nums whitespace-nowrap", !r.igstMinor && "text-text-subtle")} title={r.export ? "Export of services: no GST" : undefined}>{money(r.igstMinor, r.currency)}</span> },
    { key: "status", header: "Status", fixed: true, sortValue: (r) => r.status, csv: (r) => STATUS_TEXT[r.status] ?? r.status, cell: (r) => <StatusBadge value={r.status} label={STATUS_TEXT[r.status]} dot={false} /> },
    { key: "category", header: "Category", fixed: true, sortValue: (r) => BILLING_CATEGORY_LABEL[r.category], csv: (r) => BILLING_CATEGORY_LABEL[r.category], cell: (r) => <span className="block min-w-[5.5rem] max-w-[6.25rem] text-sm leading-snug">{BILLING_CATEGORY_LABEL[r.category]}</span> },
    {
      key: "actions", header: "Actions", fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => (
        <div className="flex flex-col items-start gap-1 whitespace-nowrap">
          <div role="group" aria-label={`Invoice ${r.number}`} className="flex items-center gap-0.5">
            <span className="mr-1 text-xs font-medium text-text-subtle">Invoice</span>
            <ViewDocButton view={{ label: "View invoice", href: r.href, title: `Invoice ${r.number} · ${r.to}` }} className={ICON_BTN}>
              <Eye aria-hidden className="size-4" />
              <span className="sr-only">View invoice {r.number}</span>
            </ViewDocButton>
            <a href={r.href} {...NEW_TAB_ATTRS} title="Download invoice" aria-label={`Download invoice ${r.number}${NEW_TAB_HINT}`} className={ICON_BTN}>
              <Download aria-hidden className="size-4" />
            </a>
          </div>
          {canSend ? (
            <button type="button" onClick={() => setSending(r)} disabled={!r.toEmail} title={r.toEmail ? `Send to ${r.toEmail}` : "No email address on file"} className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[color:var(--admin-rule)] px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none touch:min-h-11", FOCUS)}>
              <Send aria-hidden className="size-3.5" />
              Send invoice
              {!r.toEmail ? <span className="sr-only"> (no email address on file)</span> : null}
            </button>
          ) : null}
        </div>
      ),
    },
  ];

  // Ten columns at 1440 next to the sidebar: a slightly tighter cell padding keeps all of them on screen.
  const tight = columns.map((c) => ({ ...c, className: cn("px-2", c.className) }));

  return (
    <>
      <SmartTable
        caption="Invoices"
        columns={tight}
        rows={shown}
        rowKey={(r) => r.key}
        storageKey="finance-invoices-billing-v1"
        tools={false}
        pageSize={20}
        initialSort={[{ key: "date", dir: "desc" }]}
        exportName="Invoices"
        searchText={(r) => `${r.number} ${r.to} ${r.toEmail}`}
        searchPlaceholder="Search invoice number or name"
        empty="No invoices match."
        toolbar={
          <div className="flex w-full flex-col gap-2">
            <Pills label="Category" value={f.category} options={[["", "All"], ...BILLING_CATEGORIES.map((c) => [c, BILLING_CATEGORY_LABEL[c]] as const)]} counts={counts.category} onPick={(v) => pick("category", v)} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Pills label="Status" value={f.status} options={[["", "All"], ["paid", "Paid"], ["pending", "Pending"], ["refunded", "Refunded"]] as const} counts={counts.status} onPick={(v) => pick("status", v)} />
              <Pills label="Currency" value={f.currency} options={[["", "Any"], ["INR", "INR"], ["USD", "USD"]] as const} counts={counts.currency} onPick={(v) => pick("currency", v)} />
              <Pills label="Invoice to" value={f.party} options={[["", "Everyone"], ["employer", "Employers"], ["candidate", "Candidates"], ["college", "Colleges"]] as const} counts={counts.party} onPick={(v) => pick("party", v)} />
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
                  <button type="button" onClick={() => setF((p) => ({ ...p, from: "", to: "" }))} className={cn("min-h-8 rounded px-2 text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
                    Clear dates
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        }
      />
      {sending ? <SendDialog row={sending} onClose={() => setSending(null)} /> : null}
    </>
  );
}
