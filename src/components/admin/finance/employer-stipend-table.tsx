"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { HeatMark } from "@/components/admin/heat/heat-mark";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { agoLabel } from "@/components/admin/triage/format";
import { STIPEND_HEADER, STIPEND_STATUSES, STIPEND_STATUS_LABEL, stipendCsv, stipendNudge, type StipendRow, type StipendStatus } from "@/lib/admin/finance/employer-stipend";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/app/use-confirm";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const TONE: Record<StipendStatus, StatusTone> = { overdue: "danger", due: "warning", week: "info", upcoming: "neutral" };
const ORDER: Record<StipendStatus, number> = { overdue: 0, due: 1, week: 2, upcoming: 3 };
type Filter = "all" | StipendStatus;

/** `6 months / ₹96,000 / ₹48,000` with the paid part and the part still to come as one bar (the Intern stipend table's bar). */
function CycleCell({ r }: { r: StipendRow }) {
  const whole = Math.max(1, r.totalMinor, r.receivedMinor + r.remainingMinor);
  const seg = (v: number) => `${(Math.max(0, v) / whole) * 100}%`;
  return (
    <div className="min-w-[13.5rem]">
      <p className="nums whitespace-nowrap tabular-nums">
        <span className="text-text-subtle">{r.months} {r.months === 1 ? "month" : "months"} / </span>
        <span title="Book value of the engagement">{m(r.totalMinor, r.currency)}</span>
        <span className="text-text-subtle"> / </span>
        <span className="font-semibold" title="Still to come in">{m(r.remainingMinor, r.currency)}</span>
      </p>
      <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${m(r.receivedMinor, r.currency)} received, ${m(r.remainingMinor, r.currency)} still to come`}>
        <span className="h-full bg-[color:var(--admin-tile)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: seg(r.receivedMinor) }} />
        <span className="h-full bg-[color:var(--admin-bar-tint)]" style={{ width: seg(r.remainingMinor) }} />
      </div>
    </div>
  );
}

/** Nudge the company about this month, and say when it was last nudged. The same company on several rows shares one "Nudged" line. */
function NudgeCell({ r, nudgedLabel, onSent }: { r: StipendRow; nudgedLabel: string | null; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();

  async function send() {
    // An email goes to the company: one click never sends it (as on Master data).
    if (!(await ask({ title: `Nudge ${r.company}?`, body: "They get an in-app notification and an email now.", confirmLabel: "Send nudge", destructive: false }))) return;
    setBusy(true);
    setError(null);
    const res = await csrfFetch("/api/admin/nudge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "employer", id: r.employerId, ...stipendNudge(r) }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res) return setError("Couldn't reach the server. Try again.");
    if (!res.ok) return setError(out?.error ?? "Could not send the nudge.");
    onSent();
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {dialog}
      <button type="button" onClick={() => void send()} disabled={busy} className={cn(buttonClass({ variant: "outline", size: "sm" }), "whitespace-nowrap")}>
        {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
        Nudge
      </button>
      <p role="status" className={nudgedLabel ? "text-xs whitespace-nowrap text-text-subtle" : "sr-only"}>{nudgedLabel}</p>
      <p role="alert" className={error ? "max-w-[12rem] text-xs text-danger" : "sr-only"}>{error}</p>
    </div>
  );
}

/**
 * Billing › Employers › Stipend: the stipend months companies still owe, one row per running internship. `nowMs` is the
 * server's clock, so "Nudged 2 h ago" is the same on the server render and in the browser.
 */
export function EmployerStipendTable({ rows, lastNudge, nowMs }: { rows: StipendRow[]; lastNudge: Record<string, string>; nowMs: number }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sentAt, setSentAt] = useState<Record<string, number>>({});
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: rows.length, overdue: 0, due: 0, week: 0, upcoming: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.status === filter);
  const nudged = (employerId: string) => (sentAt[employerId] ? "Nudged just now" : lastNudge[employerId] ? `Nudged ${agoLabel(lastNudge[employerId], nowMs) ?? "earlier"}` : null);

  const H = STIPEND_HEADER;
  const csv = (r: StipendRow, k: keyof ReturnType<typeof stipendCsv>) => stipendCsv(r)[k];
  const columns: SmartColumn<StipendRow>[] = [
    {
      key: "company", header: H.company, fixed: true, sortValue: (r) => r.company, csv: (r) => csv(r, "company"),
      cell: (r) => (
        <div className="max-w-[14rem] min-w-0">
          <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className={cn("block truncate font-medium underline-offset-2 hover:underline focus-visible:underline", FOCUS)}>{r.company}</Link>
          {r.email ? <span className="block truncate text-xs text-text-subtle" title={r.email}>{r.email}</span> : null}
          {r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="block text-xs text-text-subtle nums hover:underline">{r.phone}</a> : null}
        </div>
      ),
    },
    { key: "heat", header: H.heat, sortValue: (r) => r.heat.score, csv: (r) => csv(r, "heat"), cell: (r) => <HeatMark heat={r.heat} id={r.proposalId} compact /> },
    {
      key: "offer", header: H.offer, sortValue: (r) => r.candidate, csv: (r) => csv(r, "offer"),
      cell: (r) => (
        <div className="min-w-[8rem]">
          <p className="max-w-[12rem] truncate" title={r.candidate}>{r.candidate}</p>
          <p className="text-xs text-text-subtle">{r.band ?? "No score yet"}</p>
        </div>
      ),
    },
    {
      key: "upcoming", header: H.upcoming, sortValue: (r) => r.nextDueOn ?? "9999-12-31", csv: (r) => csv(r, "upcoming"),
      cell: (r) => (
        <div className="whitespace-nowrap">
          <p className="nums">{m(r.monthlyMinor, r.currency)}</p>
          <p className="text-xs text-text-subtle nums">{r.nextDueOn ? `Due ${formatDate(r.nextDueOn)}` : "Not set"}</p>
        </div>
      ),
    },
    { key: "received", header: H.received, numeric: true, sortValue: (r) => r.receivedMinor, csv: (r) => csv(r, "received"), cell: (r) => <span className="nums">{r.receivedMinor ? m(r.receivedMinor, r.currency) : NONE}</span> },
    { key: "cycle", header: H.cycle, sortValue: (r) => r.remainingMinor, csv: (r) => csv(r, "cycle"), cell: (r) => <CycleCell r={r} /> },
    { key: "status", header: H.status, sortValue: (r) => ORDER[r.status], csv: (r) => csv(r, "status"), cell: (r) => <StatusBadge tone={TONE[r.status]} label={STIPEND_STATUS_LABEL[r.status]} /> },
    {
      key: "last", header: H.last, sortValue: (r) => r.lastPaid?.paidAt ?? null, csv: (r) => csv(r, "last"),
      cell: (r) =>
        r.lastPaid ? (
          <div className="whitespace-nowrap">
            <p className="nums">{m(r.lastPaid.amountMinor, r.lastPaid.currency)}</p>
            <p className="text-xs text-text-subtle nums">{r.lastPaid.paidAt ? formatDate(r.lastPaid.paidAt) : ""}</p>
          </div>
        ) : (
          NONE
        ),
    },
    { key: "timesheet", header: H.timesheet, sortValue: (r) => r.timesheet, csv: (r) => csv(r, "timesheet"), cell: (r) => <span className={cn("block max-w-[12rem]", r.timesheet === "None yet" && "text-text-subtle")}>{r.timesheet}</span> },
    {
      key: "action", header: H.action, fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => <NudgeCell r={r} nudgedLabel={nudged(r.employerId)} onSent={() => setSentAt((s) => ({ ...s, [r.employerId]: Date.now() }))} />,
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
      caption="Stipend still to receive from employers"
      exportName="Employer stipend"
      storageKey="emp-stipend-v1"
      pageSize={10}
      initialSort={[{ key: "heat", dir: "desc" }, { key: "upcoming", dir: "asc" }]}
      searchText={(r) => `${r.company} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.candidate}`}
      searchPlaceholder="Search company, candidate, email, phone"
      empty={filter === "all" ? "No company owes a stipend right now." : `Nothing ${STIPEND_STATUS_LABEL[filter].toLowerCase()}.`}
      toolbar={
        <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
          {pill("all", "All")}
          {STIPEND_STATUSES.map((s) => pill(s, STIPEND_STATUS_LABEL[s]))}
        </div>
      }
    />
  );
}
