"use client";

import { useRef, useState } from "react";

import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SlaStatus, SlaSummary } from "@/lib/admin/payroll/contract";
import type { SlaMonthRow } from "@/lib/admin/payroll/insights";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

type Scope = "active" | "past";
const SCOPE_NAME: Record<Scope, string> = { active: "Active", past: "Past" };

const n = (x: number) => x.toLocaleString("en-IN");
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""} ${iso.slice(0, 4)}`;
const unit = (d: number) => `${n(Math.abs(d))} ${Math.abs(d) === 1 ? "day" : "days"}`;
/** Submitted months: early / on the day / late. Months not yet in: counted from today. */
const daysText = (r: SlaMonthRow) =>
  r.submitted
    ? r.days < 0 ? `${unit(r.days)} early` : r.days === 0 ? "On the day" : `${unit(r.days)} late`
    : r.days > 0 ? `${unit(r.days)} overdue` : r.days === 0 ? "Due today" : `Due in ${unit(r.days)}`;

/** The four outcomes in the bar, then pending (named under it, not in the bar). `key` is the SlaSummary field. */
const SEGMENTS = [
  { key: "early", status: "early", label: "Early", tone: "bg-success" },
  { key: "onTime", status: "on_time", label: "On time", tone: "bg-info" },
  { key: "delayed", status: "delayed", label: "Delayed", tone: "bg-warning" },
  { key: "missed", status: "missed", label: "Missed", tone: "bg-danger" },
] as const satisfies readonly { key: keyof SlaSummary; status: SlaStatus; label: string; tone: string }[];
const PENDING = { key: "pending", status: "pending", label: "Pending" } as const;

type Group = { label: string; status: SlaStatus };
type Open = { scope: Scope; group: Group };

const COLUMNS: SmartColumn<SlaMonthRow>[] = [
  { key: "employer", header: "Employer", fixed: true, cell: (r) => <span className="font-medium">{r.employer}</span>, sortValue: (r) => r.employer, csv: (r) => r.employer },
  { key: "candidate", header: "Candidate", cell: (r) => r.candidate, sortValue: (r) => r.candidate, csv: (r) => r.candidate },
  { key: "month", header: "Month", cell: (r) => <span className="whitespace-nowrap">{monthLabel(r.month)}</span>, sortValue: (r) => r.month, csv: (r) => monthLabel(r.month) },
  { key: "due", header: "Due", cell: (r) => <span className="nums whitespace-nowrap">{formatDate(r.due)}</span>, sortValue: (r) => r.due, csv: (r) => r.due },
  {
    key: "submitted",
    header: "Submitted",
    cell: (r) => (r.submitted ? <span className="nums whitespace-nowrap">{formatDate(r.submitted)}</span> : <span className="text-text-subtle">Not submitted</span>),
    sortValue: (r) => r.submitted,
    csv: (r) => r.submitted ?? "Not submitted",
  },
  { key: "days", header: "Days", cell: (r) => <span className="whitespace-nowrap">{daysText(r)}</span>, sortValue: (r) => r.days, csv: daysText },
  {
    key: "status",
    header: "Payroll status",
    cell: (r) => <StatusBadge tone={r.scope === "active" ? "success" : "neutral"} label={SCOPE_NAME[r.scope]} />,
    sortValue: (r) => SCOPE_NAME[r.scope],
    csv: (r) => SCOPE_NAME[r.scope],
  },
];
const searchText = (r: SlaMonthRow) => `${r.employer} ${r.candidate}`;

function SlaList({ open, rows, onClose }: { open: Open; rows: SlaMonthRow[]; onClose: () => void }) {
  const title = `${open.group.label} timesheets · ${SCOPE_NAME[open.scope]} (${n(rows.length)})`;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="gap-4 p-4 sm:max-w-5xl sm:p-6">
        <DialogHeader className="pr-10">
          <DialogTitle className="text-base">{title}</DialogTitle>
          <DialogDescription className="sr-only">Timesheet months in this group</DialogDescription>
        </DialogHeader>
        <SmartTable
          columns={COLUMNS}
          rows={rows}
          rowKey={(r) => r.id}
          caption={title}
          storageKey="payroll-sla"
          initialSort={[{ key: "month", dir: "desc" }]}
          searchText={searchText}
          searchPlaceholder="Search employer or candidate"
          pageSize={10}
          exportName={`payroll-timesheets-${open.group.status}-${open.scope}`}
          empty="No timesheets in this group."
        />
      </DialogContent>
    </Dialog>
  );
}

function SlaBar({ scope, s, decided, onOpen }: { scope: Scope; s: SlaSummary; decided: number; onOpen: (scope: Scope, group: Group, trigger: HTMLElement) => void }) {
  const title = SCOPE_NAME[scope];
  const good = s.early + s.onTime;
  const pct = decided === 0 ? null : Math.round((good / decided) * 100);
  const aria = (label: string, count: number) => `${label}, ${n(count)} ${count === 1 ? "timesheet" : "timesheets"}, ${title} payrolls`;
  const pick = (g: { label: string; status: SlaStatus }) => (e: React.MouseEvent<HTMLButtonElement>) => onOpen(scope, { label: g.label, status: g.status }, e.currentTarget);
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <p className="nums text-sm tabular-nums text-text-subtle">
          {pct === null ? "None decided yet" : `${pct}% on time or early · ${n(decided)} ${decided === 1 ? "timesheet" : "timesheets"}`}
        </p>
      </div>
      {/* Segments are the true share, a zero draws nothing; each one opens exactly the months it counts. */}
      <div className="mt-2.5 flex h-3 w-full gap-[2px] overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]">
        {decided > 0
          ? SEGMENTS.map((g) =>
              s[g.key] > 0 ? (
                <button
                  key={g.key}
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={aria(g.label, s[g.key])}
                  onClick={pick(g)}
                  className={cn(
                    "h-full cursor-pointer transition-[filter] duration-150 first:rounded-l-full last:rounded-r-full hover:brightness-90 active:brightness-75 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                    g.tone,
                  )}
                  style={{ width: `${(s[g.key] / decided) * 100}%`, minWidth: 4 }}
                />
              ) : null,
            )
          : null}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {SEGMENTS.map((g) => (
          <li key={g.key}>
            {s[g.key] > 0 ? (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={aria(g.label, s[g.key])}
                onClick={pick(g)}
                className={cn("-mx-1.5 flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm text-text-subtle transition-colors hover:bg-[color:var(--admin-panel-2)] hover:text-foreground motion-reduce:transition-none", FOCUS)}
              >
                <span aria-hidden className={cn("size-2 shrink-0 rounded-full", g.tone)} />
                {g.label}
                <span className="nums tabular-nums text-foreground">{n(s[g.key])}</span>
              </button>
            ) : (
              <span className="flex items-center gap-2 px-0 py-1 text-sm text-text-subtle">
                <span aria-hidden className={cn("size-2 shrink-0 rounded-full opacity-40", g.tone)} />
                {g.label}
                <span className="nums tabular-nums text-foreground">0</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-text-subtle">
        {s.pending > 0 ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={aria(PENDING.label, s.pending)}
            onClick={pick(PENDING)}
            className={cn("cursor-pointer rounded-sm py-1 underline-offset-4 hover:text-foreground hover:underline", FOCUS)}
          >
            <span className="nums tabular-nums">{n(s.pending)}</span> pending, not counted
          </button>
        ) : (
          <span className="inline-block py-1">
            <span className="nums tabular-nums">0</span> pending, not counted
          </span>
        )}
      </p>
    </div>
  );
}

/** The two SLA bars; every segment and legend item opens the months behind it. `rows` is the same `months` the counts come from. */
export function SlaBreakdown({ sla, decided, rows }: { sla: Record<Scope, SlaSummary>; decided: Record<Scope, number>; rows: Record<Scope, Record<SlaStatus, SlaMonthRow[]>> }) {
  const [open, setOpen] = useState<Open | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const close = () => {
    setOpen(null);
    // Focus goes back to the segment or legend item that opened the list.
    window.setTimeout(() => trigger.current?.focus(), 0);
  };
  const onOpen = (scope: Scope, group: Group, el: HTMLElement) => {
    trigger.current = el;
    setOpen({ scope, group });
  };
  return (
    <>
      <SlaBar scope="active" s={sla.active} decided={decided.active} onOpen={onOpen} />
      <SlaBar scope="past" s={sla.past} decided={decided.past} onOpen={onOpen} />
      {open ? <SlaList open={open} rows={rows[open.scope][open.group.status]} onClose={close} /> : null}
    </>
  );
}
