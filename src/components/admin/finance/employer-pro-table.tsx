"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { NEW_TAB_ATTRS, NEW_TAB_HINT } from "@/components/ui/new-tab";
import { documentHref } from "@/lib/admin/finance/documents";
import { buttonClass } from "@/components/ui/button";
import { useReturnFocus } from "@/components/ui/return-focus";
import { announce, GrantDialog, RevokeDialog, SubscriptionNotice } from "@/app/admin/subscriptions/subscription-actions";
import {
  daysLeftLabel,
  extendBase,
  filterPro,
  NO_PRO_FILTERS,
  PRO_GST_LABEL,
  PRO_STATUS_LABEL,
  PRO_STATUSES,
  proFacets,
  proGstOf,
  proStatusOf,
  type ProFilters,
  type ProStatus,
  type ProTableRow,
} from "@/lib/admin/finance/employer-pro-table";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

type ProInvoice = NonNullable<ProTableRow["invoices"]>[number];
/** One line per invoice, stacked the same way in every invoice column so a row's date, number and buttons line up. */
function invoiceLines(r: ProTableRow, line: (i: ProInvoice) => React.ReactNode, explain = false) {
  // Without an invoice only the last column says why (once); the date and number columns show a dash.
  if (!r.invoices?.length) return explain ? <span className="whitespace-nowrap text-text-subtle">{r.source === "manual" || !r.amountMinor ? "Granted, no invoice" : "No invoice"}</span> : <span className="text-text-subtle">—</span>;
  return (
    <ul className="space-y-1">
      {r.invoices.map((i) => (
        <li key={i.paymentId} className="flex min-h-8 items-center whitespace-nowrap">{line(i)}</li>
      ))}
    </ul>
  );
}
const DATE = "h-9 rounded-md border border-ink-300 bg-transparent px-2 text-sm nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
const TONE: Record<ProStatus, StatusTone> = { active: "success", expired: "neutral", revoked: "danger" };
const m = (minor: number, cur: string | null) => formatMoney(minor, cur ?? "INR", { zeroLabel: false, decimals: 2 });
const cur = (r: ProTableRow) => (r.currency ?? "INR").toUpperCase();
const day = (iso: string | null) => (iso ? formatDate(iso) : "");

/** "CGST ₹900 · SGST ₹900", "IGST ₹1,800" or "No GST", as text for the CSV. */
function gstText(r: ProTableRow): string {
  const g = proGstOf(r);
  if (g === "cgst") return `CGST ${m(r.cgstMinor ?? 0, r.currency)} + SGST ${m(r.sgstMinor ?? 0, r.currency)}`;
  if (g === "igst") return `IGST ${m(r.igstMinor ?? 0, r.currency)}`;
  return r.feeExGstMinor == null ? "Granted, no GST" : "No GST";
}

type Pill<K extends string> = { key: K; label: string };
/** One pill row; `counts` adds how many rows each pill shows (left out for the date switch, which filters nothing alone). */
function Pills<K extends string>({ label, items, value, counts, onPick }: { label: string; items: Pill<K>[]; value: K; counts?: Record<string, number>; onPick: (k: K) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
      {items.map((p) => (
        <button key={p.key || "all"} type="button" aria-pressed={value === p.key} onClick={() => onPick(p.key)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors motion-reduce:transition-none touch:min-h-11", FOCUS, value === p.key ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
          {p.label}
          {counts ? <span className="nums ml-1 text-xs text-text-subtle">{(counts[p.key || "all"] ?? 0).toLocaleString("en-IN")}</span> : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Billing › Employers › Findtern Pro (owner brief, 4 Dec 2026): company, status, dates and days left, GST split, currency and
 * amount, with Extend (the grant route, presets from the current end) and Revoke (the revoke route) on each row.
 */
export function EmployerProTable({ rows, today, canWrite }: { rows: ProTableRow[]; today: string; canWrite: boolean }) {
  const router = useRouter();
  const focus = useReturnFocus();
  const [f, setF] = useState<ProFilters>(NO_PRO_FILTERS);
  const [open, setOpen] = useState<{ kind: "extend" | "revoke"; row: ProTableRow } | null>(null);
  const shown = useMemo(() => filterPro(rows, f), [rows, f]);
  const facets = useMemo(() => proFacets(rows, f), [rows, f]);
  const set = (over: Partial<ProFilters>) => setF((prev) => ({ ...prev, ...over }));
  const close = (o: boolean) => {
    if (o) return;
    setOpen(null);
    focus.restore();
  };
  // The green line over the table says what happened (the Subscriptions page's notice), then the list reloads.
  const done = (text: string) => {
    announce(text);
    router.refresh();
  };

  const columns: SmartColumn<ProTableRow>[] = [
    { key: "company", header: "Company name", fixed: true, sortValue: (r) => r.company.toLowerCase(), csv: (r) => r.company, cell: (r) => <span className="block max-w-[14rem] truncate font-medium" title={r.company}>{r.company}</span> },
    { key: "phone", header: "Phone", csv: (r) => r.phone ?? "", cell: (r) => (r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{r.phone}</a> : NONE) },
    { key: "email", header: "Email", sortValue: (r) => r.email.toLowerCase(), csv: (r) => r.email, cell: (r) => (r.email ? <a href={`mailto:${r.email}`} className="block max-w-[14rem] truncate hover:underline" title={r.email}>{r.email}</a> : NONE) },
    {
      key: "status", header: "Status", sortValue: (r) => PRO_STATUSES.indexOf(proStatusOf(r)), csv: (r) => PRO_STATUS_LABEL[proStatusOf(r)],
      cell: (r) => {
        const s = proStatusOf(r);
        return (
          <div className="flex flex-col items-start gap-1 whitespace-nowrap">
            <StatusBadge tone={TONE[s]} label={PRO_STATUS_LABEL[s]} />
            {r.status === "expiring" ? <span className="text-xs text-warning">Ending soon</span> : null}
          </div>
        );
      },
    },
    { key: "start", header: "Start date", sortValue: (r) => r.startedAt, csv: (r) => day(r.startedAt), cell: (r) => (r.startedAt ? <span className="nums whitespace-nowrap">{day(r.startedAt)}</span> : NONE) },
    {
      key: "end", header: "End date", sortValue: (r) => r.endsAt, csv: (r) => `${day(r.endsAt)}${r.grantedEnd ? " (extended)" : ""}`,
      cell: (r) =>
        r.endsAt ? (
          <div className="whitespace-nowrap">
            <p className="nums">{day(r.endsAt)}</p>
            {r.grantedEnd ? <p className="text-xs text-text-subtle">{r.amountMinor == null ? "Granted" : "Extended"}</p> : null}
          </div>
        ) : (
          NONE
        ),
    },
    {
      key: "days", header: "Days left", numeric: true, sortValue: (r) => (proStatusOf(r) === "active" ? (r.daysLeft ?? 0) : -1), csv: (r) => daysLeftLabel(r),
      cell: (r) => {
        const t = daysLeftLabel(r);
        return <span className={cn("nums whitespace-nowrap", t === "Expired" || t === "—" ? "text-text-subtle" : r.status === "expiring" && "font-semibold text-warning")}>{t}</span>;
      },
    },
    {
      key: "gst", header: "GST", sortValue: (r) => r.gstMinor ?? null, csv: (r) => `${PRO_GST_LABEL[proGstOf(r)]}${r.gstMinor ? `: ${gstText(r)}` : ""}`,
      cell: (r) => {
        const g = proGstOf(r);
        if (g === "none") return <span className="whitespace-nowrap text-text-subtle">{r.feeExGstMinor == null ? "Granted" : "No GST"}</span>;
        return (
          <div className="whitespace-nowrap">
            <p className="text-xs font-medium">{PRO_GST_LABEL[g]}</p>
            <p className="nums text-sm">{g === "cgst" ? `${m(r.cgstMinor ?? 0, r.currency)} + ${m(r.sgstMinor ?? 0, r.currency)}` : m(r.igstMinor ?? 0, r.currency)}</p>
          </div>
        );
      },
    },
    {
      key: "amount", header: "Billed", numeric: true, sortValue: (r) => r.amountMinor ?? null,
      csv: (r) => (r.amountMinor == null ? "Granted, no payment" : `${cur(r)} ${(r.amountMinor / 100).toFixed(2)}`),
      cell: (r) =>
        r.amountMinor == null ? (
          <span className="whitespace-nowrap text-text-subtle">Granted</span>
        ) : (
          <div className="whitespace-nowrap">
            <p className="nums font-medium">{m(r.amountMinor, r.currency)}</p>
            <p className="text-xs text-text-subtle nums">{cur(r)}{r.feeExGstMinor != null && r.gstMinor ? ` · ${m(r.feeExGstMinor, r.currency)} + GST` : ""}</p>
          </div>
        ),
    },
    { key: "currency", header: "Currency", sortValue: (r) => cur(r), csv: (r) => cur(r), cell: (r) => <span className="font-medium">{cur(r) === "USD" ? "USD ($)" : "INR (₹)"}</span> },    // Every Pro invoice the company was billed (renewals add one), newest first, one line each across these three columns:
    // date, number, then view in a window or download (owner, 5 Dec 2026). The invoice date is the day the order settled.
    {
      key: "invoiceDate", header: "Invoice date", sortValue: (r) => r.invoices?.[0]?.paidAt ?? null, csv: (r) => (r.invoices ?? []).map((i) => (i.paidAt ? day(i.paidAt) : "")).join("; "),
      cell: (r) => invoiceLines(r, (i) => <span className="nums">{i.paidAt ? day(i.paidAt) : "-"}</span>),
    },
    {
      key: "invoiceNo", header: "Invoice no.", sortValue: (r) => r.invoices?.[0]?.number ?? null, csv: (r) => (r.invoices ?? []).map((i) => i.number).join("; "),
      cell: (r) => invoiceLines(r, (i) => <span className="nums font-medium">{i.number}</span>),
    },
    {
      key: "invoice", header: "Invoice",
      cell: (r) =>
        invoiceLines(r, (i) => {
          const href = documentHref("invoice", i.paymentId, "employer");
          return (
            <span className="flex items-center gap-3">
              <ViewDocButton view={{ label: "View", href, title: `Findtern Pro invoice ${i.number} · ${r.company}` }}>View</ViewDocButton>
              <a href={href} {...NEW_TAB_ATTRS} aria-label={`Download invoice ${i.number}${NEW_TAB_HINT}`} className={cn("inline-flex min-h-8 items-center gap-1 rounded-sm text-sm font-medium text-foreground underline-offset-4 hover:underline touch:min-h-11", FOCUS)}>
                <Download className="size-3.5" aria-hidden />
                Download
              </a>
            </span>
          );
        }, true),
    },
  ];
  if (canWrite) {
    columns.push({
      key: "actions", header: "Actions", fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => (
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => { focus.remember(); setOpen({ kind: "extend", row: r }); }} className={cn(buttonClass({ variant: "outline", size: "sm" }), "whitespace-nowrap")}>
            Extend
          </button>
          <button
            type="button"
            disabled={proStatusOf(r) !== "active"}
            title={proStatusOf(r) === "active" ? undefined : "Only active access can be revoked"}
            onClick={() => { focus.remember(); setOpen({ kind: "revoke", row: r }); }}
            className={cn(buttonClass({ variant: "ghost", size: "sm" }), "whitespace-nowrap text-danger hover:bg-danger-soft disabled:text-text-subtle disabled:hover:bg-transparent")}
          >
            Revoke
          </button>
        </div>
      ),
    });
  }

  const company = open ? { id: open.row.employerId, name: open.row.company } : null;
  return (
    <div className="space-y-2">
      <SubscriptionNotice />
      <SmartTable
        caption="Findtern Pro subscriptions"
        columns={columns}
        rows={shown}
        rowKey={(r) => r.employerId}
        storageKey="emp-pro-v1"
        pageSize={10}
        exportName="Findtern Pro subscriptions"
        initialSort={[{ key: "end", dir: "asc" }]}
        searchText={(r) => `${r.company} ${r.email} ${r.phone ?? ""}`}
        searchPlaceholder="Search company or email"
        empty={rows.length ? "No subscription matches these filters." : "No company has Findtern Pro yet."}
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
            <div className="inline-flex flex-wrap items-center gap-2 text-sm">
              <Pills label="Filter dates by" items={[{ key: "start", label: "Start date" }, { key: "end", label: "End date" }]} value={f.dateBy} onPick={(k) => set({ dateBy: k as "start" | "end" })} />
              <label className="inline-flex items-center gap-1.5">
                <span className="text-text-subtle">From</span>
                <DateInput value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} aria-label={`${f.dateBy === "start" ? "Start" : "End"} date from`} className={DATE} />
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span className="text-text-subtle">To</span>
                <DateInput value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label={`${f.dateBy === "start" ? "Start" : "End"} date to`} className={DATE} />
              </label>
              {f.from || f.to ? (
                <button type="button" onClick={() => set({ from: "", to: "" })} className={cn("min-h-8 rounded px-2 text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
                  Clear dates
                </button>
              ) : null}
            </div>
            <Pills label="Status" items={[{ key: "", label: "All" }, ...PRO_STATUSES.map((s) => ({ key: s, label: PRO_STATUS_LABEL[s] }))]} value={f.status} counts={facets.status} onPick={(k) => set({ status: k as ProFilters["status"] })} />
            <Pills label="Currency" items={[{ key: "", label: "All" }, { key: "INR", label: "INR" }, { key: "USD", label: "USD" }]} value={f.currency} counts={facets.currency} onPick={(k) => set({ currency: k as ProFilters["currency"] })} />
            <Pills label="GST" items={[{ key: "", label: "All" }, { key: "cgst", label: "CGST" }, { key: "igst", label: "IGST" }, { key: "none", label: "No GST" }]} value={f.gst} counts={facets.gst} onPick={(k) => set({ gst: k as ProFilters["gst"] })} />
          </div>
        }
      />
      {open?.kind === "extend" ? <GrantDialog company={company} open onOpenChange={close} onDone={done} extendFrom={extendBase(open.row.endsAt, today)} /> : null}
      {open?.kind === "revoke" ? <RevokeDialog company={company} open onOpenChange={close} onDone={done} /> : null}
    </div>
  );
}
