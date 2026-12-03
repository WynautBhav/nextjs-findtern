"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { FILTER_SELECT } from "@/components/admin/filter-controls";
import {
  LEDGER_FILTER_LABEL,
  LEDGER_FILTERS,
  LEDGER_LINE_LABEL,
  LEDGER_STATUS_LABEL,
  ledgerFilter,
  type LedgerFilter,
  type LedgerLine,
  type LedgerRow,
  type LedgerStatus,
} from "@/lib/admin/finance/candidate-ledger";
import type { SheetView } from "@/lib/admin/finance/stipend-sheets";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const NAME_LINK = cn("font-medium underline-offset-2 hover:underline", FOCUS, "rounded-sm");
const STATUS_TONE: Record<LedgerStatus, StatusTone> = { payroll: "info", placed: "success", interning: "warning", completed: "neutral" };
/** One hue per stream, the same in the strip, its key and each line's mark. */
const STREAM_FILL: Record<LedgerLine["kind"], string> = {
  internship: "bg-[color:var(--admin-tile)]",
  payroll: "bg-[color:var(--admin-pop)]",
  direct: "bg-[color:var(--admin-hatch)]",
  unlinked: "bg-[repeating-linear-gradient(135deg,var(--admin-hatch)_0_2px,transparent_2px_5px)]",
};
const ACTION = cn("inline-flex min-h-8 items-center rounded-md border border-[color:var(--admin-rule)] px-2.5 text-xs transition-colors hover:bg-[color:var(--admin-panel-2)] active:translate-y-px", FOCUS);

export function CandidateLedger({ rows }: { rows: LedgerRow[] }) {
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const [open, setOpen] = useState<LedgerRow | null>(null);
  const filterId = useId();
  const list = rows.filter((r) => ledgerFilter(r, filter));

  const columns: SmartColumn<LedgerRow>[] = [
    {
      key: "name",
      header: "Candidate",
      fixed: true,
      sortValue: (r) => r.name,
      cell: (r) => (
        <Link href={`/admin/interns/${encodeURIComponent(r.internId)}`} className={cn(NAME_LINK, "whitespace-nowrap")}>
          {r.name}
        </Link>
      ),
    },
    { key: "email", header: "Email", sortValue: (r) => r.email, cell: (r) => (r.email ? <span className="block max-w-[16rem] truncate">{r.email}</span> : NONE) },
    { key: "phone", header: "Phone", sortValue: (r) => r.phone, cell: (r) => (r.phone ? <span className="nums whitespace-nowrap">{r.phone}</span> : NONE) },
    {
      key: "internships",
      header: "Internships completed",
      numeric: true,
      sortValue: (r) => r.internshipsCompleted,
      cell: (r) => (
        <span className="nums">
          {r.internshipsCompleted}
          <span className="text-text-subtle"> of {r.internships}</span>
        </span>
      ),
    },
    {
      key: "total",
      header: "Total value",
      numeric: true,
      sortValue: (r) => r.totalMinor,
      cell: (r) => (
        <button
          type="button"
          onClick={() => setOpen(r)}
          aria-haspopup="dialog"
          aria-label={`${r.name}: ${inr(r.totalMinor)}. Open the breakdown`}
          className={cn(
            "group nums inline-flex min-h-8 items-center gap-1 rounded-full border border-[color:var(--admin-rule)] px-3 font-medium whitespace-nowrap",
            "transition-[background-color,border-color,transform] duration-150 hover:border-[color:var(--admin-tile)] hover:bg-[color:var(--admin-panel-2)] active:translate-y-px motion-reduce:transition-none",
            FOCUS,
          )}
        >
          {inr(r.totalMinor)}
          <ArrowUpRight className="size-3.5 text-text-subtle transition-transform duration-150 group-hover:translate-x-px group-hover:-translate-y-px motion-reduce:transition-none" aria-hidden />
        </button>
      ),
    },
    { key: "status", header: "Status", sortValue: (r) => r.status, cell: (r) => <StatusBadge tone={STATUS_TONE[r.status]} label={LEDGER_STATUS_LABEL[r.status]} /> },
    { key: "fulltime", header: "Full-time offers", numeric: true, sortValue: (r) => r.fullTimeOffers, cell: (r) => <span className={cn("nums", !r.fullTimeOffers && "text-text-subtle")}>{r.fullTimeOffers}</span> },
    { key: "last", header: "Last payout", numeric: true, sortValue: (r) => r.lastPayoutAt, cell: (r) => (r.lastPayoutAt ? <span className="nums whitespace-nowrap">{formatDate(r.lastPayoutAt)}</span> : NONE) },
  ];

  const hires = rows.reduce((n, r) => n + r.lines.filter((l) => l.proposalId).length, 0);
  return (
    <>
      {/* Ties to the tree above: its "hired" counts hires; a converted intern is one candidate with two hires. */}
      <p className="nums mb-3 text-xs text-text-subtle">
        {rows.length} {rows.length === 1 ? "candidate" : "candidates"} · {hires} {hires === 1 ? "hire" : "hires"} (an intern who converted to full time is one candidate with two hires)
      </p>
      <SmartTable
        columns={columns}
        rows={list}
        rowKey={(r) => r.internId}
        caption="Candidate earnings"
        exportName="Candidate earnings"
        storageKey="intern-candidate-ledger"
        initialSort={[{ key: "total", dir: "desc" }]}
        searchText={(r) => `${r.name} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\D/g, "")}`}
        searchPlaceholder="Search name, email or phone"
        empty={filter === "all" ? "Nobody has been hired through Findtern yet." : "Nobody matches this filter."}
        toolbar={
          <label htmlFor={filterId} className="inline-flex items-center gap-2 text-sm">
            <span className="text-text-subtle">Show</span>
            <select id={filterId} value={filter} onChange={(e) => setFilter(e.target.value as LedgerFilter)} className={FILTER_SELECT}>
              {LEDGER_FILTERS.map((f) => (
                <option key={f} value={f}>
                  {LEDGER_FILTER_LABEL[f]} ({rows.filter((r) => ledgerFilter(r, f)).length})
                </option>
              ))}
            </select>
          </label>
        }
      />
      <Sheet open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 motion-reduce:animate-none sm:max-w-xl">
          {open ? <Breakdown row={open} /> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Breakdown({ row }: { row: LedgerRow }) {
  const kinds = (["internship", "payroll", "direct", "unlinked"] as const)
    .map((k) => ({ k, minor: row.lines.filter((l) => l.kind === k).reduce((n, l) => n + l.valueMinor, 0) }))
    .filter((s) => s.minor > 0);
  const sum = row.lines.reduce((n, l) => n + l.valueMinor, 0);
  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="gap-1 border-b border-[color:var(--admin-rule)] p-5 pr-14">
        <SheetTitle className="text-base">{row.name}</SheetTitle>
        <SheetDescription className="nums text-xs">
          {[row.email, row.phone].filter(Boolean).join(" · ") || "No email or phone on file"}
        </SheetDescription>
        <Link href={`/admin/interns/${encodeURIComponent(row.internId)}`} className={cn("mt-1 inline-flex w-fit items-center gap-1 text-xs text-text-subtle hover:text-foreground hover:underline", FOCUS, "rounded-sm")}>
          Open profile <ArrowUpRight className="size-3" aria-hidden />
        </Link>
      </SheetHeader>

      <div className="space-y-3 border-b border-[color:var(--admin-rule)] p-5">
        <p className="text-xs text-text-subtle">Total value through Findtern</p>
        <p className="nums text-2xl font-semibold leading-none">{inr(row.totalMinor)}</p>
        {sum > 0 ? (
          <>
            {/* The candidate's total, split by stream: the one picture of where it came from. */}
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={kinds.map((s) => `${LEDGER_LINE_LABEL[s.k]} ${inr(s.minor)}`).join(", ")}>
              {kinds.map((s) => (
                <span key={s.k} className={cn("h-full first:rounded-l-full last:rounded-r-full", STREAM_FILL[s.k])} style={{ width: `${(s.minor / sum) * 100}%` }} />
              ))}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {kinds.map((s) => (
                <li key={s.k} className="inline-flex items-center gap-1.5">
                  <span className={cn("size-2 rounded-full", STREAM_FILL[s.k])} aria-hidden />
                  <span className="text-text-subtle">{LEDGER_LINE_LABEL[s.k]}</span>
                  <span className="nums">{inr(s.minor)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-text-subtle">Hired, nothing paid out yet.</p>
        )}
      </div>

      <ol className="flex-1 divide-y divide-[color:var(--admin-rule)]">
        {row.lines.map((l, i) => (
          <LineItem key={l.proposalId ?? `unlinked-${i}`} line={l} person={row.name} />
        ))}
      </ol>

      <p className="nums border-t border-[color:var(--admin-rule)] px-5 py-3 text-xs text-text-subtle">
        {row.lines.length} {row.lines.length === 1 ? "line" : "lines"} add up to {inr(sum)}
      </p>
    </div>
  );
}

function LineItem({ line, person }: { line: LedgerLine; person: string }) {
  const [panel, setPanel] = useState<"payments" | "sheets" | null>(null);
  const toggle = (p: "payments" | "sheets") => setPanel((cur) => (cur === p ? null : p));
  const panelId = useId();
  const when = line.startDate ? `from ${formatDate(line.startDate)}` : null;
  const detail =
    line.kind === "internship"
      ? [line.unpaid ? "Unpaid internship (no stipend in the offer)" : null, line.months ? `${line.months} ${line.months === 1 ? "month" : "months"}` : null, when, line.completed ? "completed" : null].filter(Boolean).join(" · ")
      : line.kind === "direct"
        ? ["Annual CTC offered through Findtern", when].filter(Boolean).join(" · ")
        : line.kind === "payroll"
          ? ["Salary paid through Findtern payroll", when].filter(Boolean).join(" · ")
          : "Paid out, but the internship it belongs to is not on file";
  return (
    <li className="space-y-2 px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <p className="inline-flex items-center gap-1.5 text-xs text-text-subtle">
            <span className={cn("size-2 rounded-full", STREAM_FILL[line.kind])} aria-hidden />
            {LEDGER_LINE_LABEL[line.kind]}
          </p>
          <p className="truncate text-sm font-medium">{line.company ? `${line.company} · ${line.role}` : "Unlinked payouts"}</p>
          <p className="text-xs text-text-subtle">{detail}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="nums text-sm font-medium">{inr(line.valueMinor)}</p>
          {line.kind === "internship" && line.bonusMinor > 0 ? (
            <p className="nums text-xs text-text-subtle">
              {inr(line.stipendMinor)} stipend + {inr(line.bonusMinor)} bonus
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {line.proposalId ? <ViewDocButton view={{ label: "View offer", href: `/offer-preview/${encodeURIComponent(line.proposalId)}`, title: `Offer as ${person} sees it · ${line.company ?? ""}` }} className={ACTION} /> : null}
        {line.kind === "internship" && line.proposalId ? (
          <button type="button" className={cn(ACTION, panel === "sheets" && "bg-[color:var(--admin-panel-2)]")} aria-expanded={panel === "sheets"} aria-controls={panelId} onClick={() => toggle("sheets")}>
            View timesheets
          </button>
        ) : null}
        {line.kind !== "direct" ? (
          <button type="button" className={cn(ACTION, panel === "payments" && "bg-[color:var(--admin-panel-2)]")} aria-expanded={panel === "payments"} aria-controls={panelId} onClick={() => toggle("payments")}>
            Check payments ({line.payouts.length})
          </button>
        ) : null}
      </div>
      <div id={panelId}>
        {panel === "payments" ? <Payments line={line} /> : null}
        {panel === "sheets" && line.proposalId ? <Sheets proposalId={line.proposalId} /> : null}
      </div>
    </li>
  );
}

const KIND_LABEL = { stipend: "Stipend", completion_bonus: "Completion bonus", payroll: "Payroll salary" } as const;

function Payments({ line }: { line: LedgerLine }) {
  if (!line.payouts.length) return <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 text-xs text-text-subtle">Nothing paid out on this yet.</p>;
  const rows = [...line.payouts].sort((a, b) => (a.paidAt ?? "").localeCompare(b.paidAt ?? ""));
  return (
    <table className="w-full text-xs">
      <caption className="sr-only">Payouts</caption>
      <thead>
        <tr className="text-text-subtle">
          <th className="py-1 text-left font-normal">Paid on</th>
          <th className="py-1 text-left font-normal">For</th>
          <th className="py-1 text-left font-normal">Reference</th>
          <th className="py-1 text-right font-normal">Amount</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[color:var(--admin-rule)]">
        {rows.map((p) => (
          <tr key={p.id}>
            <td className="nums py-1.5 whitespace-nowrap">{p.paidAt ? formatDate(p.paidAt) : "—"}</td>
            <td className="py-1.5">{KIND_LABEL[p.kind]}</td>
            <td className="py-1.5 font-mono text-[11px]">{p.reference ?? "—"}</td>
            <td className="nums py-1.5 text-right">{inr(p.amountMinor)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Sheets({ proposalId }: { proposalId: string }) {
  const [state, setState] = useState<{ sheets: SheetView[] } | "loading" | "error">("loading");
  useEffect(() => {
    let live = true;
    fetch(`/api/admin/proposals/${encodeURIComponent(proposalId)}/timesheets`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j: { sheets: SheetView[] }) => live && setState({ sheets: j.sheets }))
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [proposalId]);
  if (state === "loading")
    return (
      <div className="space-y-1.5" aria-busy="true" aria-label="Loading timesheets">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
      </div>
    );
  if (state === "error") return <p role="alert" className="text-xs text-text-subtle">Could not load the timesheets. Close and open again.</p>;
  if (!state.sheets.length) return <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 text-xs text-text-subtle">No timesheet sent yet.</p>;
  return (
    <ul className="divide-y divide-[color:var(--admin-rule)] text-xs">
      {state.sheets.map((s) => {
        const hours = s.days.reduce((n, d) => n + d.hours, 0);
        return (
          <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
            <span className="nums">
              {formatDate(s.start)} to {formatDate(s.end)}
            </span>
            <span className="flex items-center gap-3">
              <span className="nums">{Number(hours.toFixed(1))} h</span>
              <StatusBadge tone={s.status === "approved" ? "success" : s.status === "rejected" ? "danger" : "neutral"} label={s.status === "approved" ? "Approved" : s.status === "submitted" ? "Waiting" : s.status === "rejected" ? "Sent back" : "Draft"} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
