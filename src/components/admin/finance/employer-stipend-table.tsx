"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { HeatMark } from "@/components/admin/heat/heat-mark";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { StipendSheetsWindow } from "@/components/admin/finance/stipend-sheets-window";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { agoLabel } from "@/components/admin/triage/format";
import { cycleSheet, dueInRange, STIPEND_HEADER, STIPEND_STATUSES, STIPEND_STATUS_LABEL, stipendCsv, stipendNudge, timesheetLine, type StipendRow, type StipendStatus } from "@/lib/admin/finance/employer-stipend";
import { DateInput } from "@/components/admin/date-input";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useConfirm } from "@/components/app/use-confirm";
import { useReturnFocus } from "@/components/ui/return-focus";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
/** The Invoices tab's date field. */
const DATE = "h-9 rounded-md border border-ink-300 bg-transparent px-2 text-sm nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const TONE: Record<StipendStatus, StatusTone> = { overdue: "danger", due: "warning", week: "info", upcoming: "neutral" };
const ORDER: Record<StipendStatus, number> = { overdue: 0, due: 1, week: 2, upcoming: 3 };
type Filter = "all" | StipendStatus;

/** `6 months / ₹96,000 / ₹48,000` with the paid part and the part still to come as one bar (the Intern stipend table's bar). */
function CycleCell({ r }: { r: StipendRow }) {
  const whole = Math.max(1, r.totalMinor, r.receivedMinor + r.remainingMinor);
  const seg = (v: number) => `${(Math.max(0, v) / whole) * 100}%`;
  return (
    <div className="min-w-max">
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
 * The Timesheet entry opens the sheet of the upcoming payment's month (else the latest approved one) in a window over
 * the list, with every other sheet folded. The latest sheet's state stays under it when it is a newer one.
 */
function SheetsCell({ r }: { r: StipendRow }) {
  const [open, setOpen] = useState(false);
  const focus = useReturnFocus();
  const pick = cycleSheet(r.sheets, r.nextMonth);
  if (!pick) return <span className="block whitespace-nowrap text-text-subtle">{r.timesheet}</span>;
  const { sheet, forPayout } = pick;
  const line = timesheetLine({ status: sheet.status, periodStart: sheet.start, periodEnd: sheet.end });
  return (
    <div className="flex min-w-max flex-col items-start gap-0.5">
      <button type="button" onClick={() => { focus.remember(); setOpen(true); }} className={cn("rounded-sm text-left font-medium whitespace-nowrap underline decoration-ink-300 underline-offset-4 hover:decoration-current", FOCUS)}>
        {line}
      </button>
      <span className="text-xs whitespace-nowrap text-text-subtle">
        {line !== r.timesheet ? `Latest: ${r.timesheet} · ` : ""}
        <span className="nums">{r.sheets.length}</span> {r.sheets.length === 1 ? "sheet" : "sheets"}
        {forPayout && r.nextMonth ? ` · for month ${r.nextMonth.k}` : ""}
      </span>
      {open ? (
        <Dialog open onOpenChange={(o) => { setOpen(o); if (!o) focus.restore(); }}>
          <DialogContent showCloseButton={false} className="border-0 bg-transparent p-2 shadow-none sm:max-w-2xl">
            <DialogTitle className="sr-only">Timesheets of {r.candidate}</DialogTitle>
            <StipendSheetsWindow person={{ name: `${r.candidate} · ${r.company}`, email: r.email, phone: r.phone }} sheets={r.sheets} closeLabel="Close" openId={sheet.id} openLabel={forPayout && r.nextMonth ? `Month ${r.nextMonth.k} payout` : "Latest approved"} />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Roll the hire's pending timesheet credits over: they come off the company's next payment (the checkout's own rule). */
function RollOver({ r }: { r: StipendRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const total = r.credit.pending.reduce((a, c) => a + c.amountMinor, 0);
  if (!r.credit.pending.length) return null;
  async function go() {
    const months = r.credit.pending.map((c) => c.month).join(", ");
    if (!(await ask({ title: `Roll over ${m(total, r.currency)}?`, body: `Hours not worked in month ${months}. It comes off ${r.company}'s next payment.`, confirmLabel: "Roll over", destructive: false }))) return;
    setBusy(true);
    setError(null);
    for (const c of r.credit.pending) {
      const res = await csrfFetch(`/api/admin/billing/credits/${encodeURIComponent(c.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rollover" }) }).catch(() => null);
      if (!res?.ok) {
        const out = (await res?.json().catch(() => null)) as { error?: string } | null;
        setBusy(false);
        setError(!res ? "Couldn't reach the server. Try again." : res.status === 403 ? "You need permission to change transactions." : (out?.error ?? "Could not roll over."));
        router.refresh();
        return;
      }
    }
    setBusy(false);
    router.refresh();
  }
  return (
    <>
      {dialog}
      <button type="button" onClick={() => void go()} disabled={busy} className={cn(buttonClass({ variant: "primary", size: "sm" }), "whitespace-nowrap")}>
        {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
        Roll over {m(total, r.currency)}
      </button>
      <p role="alert" className={error ? "max-w-[12rem] text-xs text-danger" : "sr-only"}>{error}</p>
    </>
  );
}

/**
 * Billing › Employers › Stipend: the stipend months companies still owe, one row per running internship. `nowMs` is the
 * server's clock, so "Nudged 2 h ago" is the same on the server render and in the browser.
 */
export function EmployerStipendTable({ rows, lastNudge, nowMs, canWrite = false }: { rows: StipendRow[]; lastNudge: Record<string, string>; nowMs: number; canWrite?: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sentAt, setSentAt] = useState<Record<string, number>>({});
  // The date range comes first: the status counts and the total are of the rows in range.
  const ranged = useMemo(() => dueInRange(rows, from, to).rows, [rows, from, to]);
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: ranged.length, overdue: 0, due: 0, week: 0, upcoming: 0 };
    for (const r of ranged) c[r.status] += 1;
    return c;
  }, [ranged]);
  const list = filter === "all" ? ranged : ranged.filter((r) => r.status === filter);
  const due = dueInRange(list, "", "").due;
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
    { key: "fpoc", header: H.fpoc, sortValue: (r) => r.fpoc, csv: (r) => csv(r, "fpoc"), cell: (r) => (r.fpoc ? <span className="block max-w-[10rem] truncate" title={r.fpoc}>{r.fpoc}</span> : NONE) },
    { key: "heat", header: H.heat, sortValue: (r) => r.heat.score, csv: (r) => csv(r, "heat"), cell: (r) => <HeatMark heat={r.heat} id={r.proposalId} compact /> },
    {
      key: "offer", header: H.offer, sortValue: (r) => r.candidate, csv: (r) => csv(r, "offer"),
      cell: (r) => (
        // The whole entry opens the proposal exactly as the company sent it to the candidate (the intern's own offer view,
        // /offer-preview, as the Intern stipend tab uses), in a window over the list. Owner, 4 Dec: not the admin summary PDF.
        <ViewDocButton
          view={{ label: "View offer", href: `/offer-preview/${encodeURIComponent(r.proposalId)}`, title: `Offer ${r.company} sent to ${r.candidate}` }}
          className="group -m-1.5 block min-w-[8rem] max-w-[13rem] rounded-md p-1.5 text-left font-normal transition-colors hover:bg-[color:var(--admin-panel-2)] hover:no-underline motion-reduce:transition-none"
        >
          <span className="block truncate font-medium" title={r.role}>{r.role}</span>
          <span className="block truncate text-xs" title={r.candidate}>{r.candidate}</span>
          <span className="block text-xs text-text-subtle">{r.band ?? "No score yet"}</span>
          <span className="mt-0.5 block text-xs font-medium whitespace-nowrap underline-offset-4 group-hover:underline">View offer</span>
        </ViewDocButton>
      ),
    },
    {
      key: "upcoming", header: H.upcoming, sortValue: (r) => r.nextDueOn ?? "9999-12-31", csv: (r) => csv(r, "upcoming"),
      cell: (r) => (
        <div className="min-w-max whitespace-nowrap">
          {r.nextMonth ? <p className="text-xs font-medium nums">Month {r.nextMonth.k} of {r.months} · {formatDate(r.nextMonth.start)} to {formatDate(r.nextMonth.end)}</p> : null}
          <p className="nums">
            {r.nextNetMinor < r.monthlyMinor ? <s className="mr-1.5 text-text-subtle">{m(r.monthlyMinor, r.currency)}</s> : null}
            <span className={cn(r.nextNetMinor < r.monthlyMinor && "font-semibold")}>{m(r.nextNetMinor, r.currency)}</span>
          </p>
          {r.nextNetMinor < r.monthlyMinor ? <p className="text-xs text-success nums">{m(r.monthlyMinor - r.nextNetMinor, r.currency)} credit rolled over</p> : null}
          {r.credit.pending.length ? <p className="text-xs text-warning nums">{m(r.credit.pending.reduce((a, c) => a + c.amountMinor, 0), r.currency)} short hours to decide</p> : null}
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
          <div className="min-w-max whitespace-nowrap">
            <p className="nums">{m(r.lastPaid.amountMinor, r.lastPaid.currency)}</p>
            <p className="text-xs text-text-subtle nums">{[r.lastPaidFor, r.lastPaid.paidAt ? formatDate(r.lastPaid.paidAt) : ""].filter(Boolean).join(" · ")}</p>
          </div>
        ) : (
          NONE
        ),
    },
    { key: "timesheet", header: H.timesheet, sortValue: (r) => r.timesheet, csv: (r) => csv(r, "timesheet"), cell: (r) => <SheetsCell r={r} /> },
    {
      key: "action", header: H.action, fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => (
        <div className="flex flex-col items-start gap-1.5">
          {canWrite ? <RollOver r={r} /> : null}
          <NudgeCell r={r} nudgedLabel={nudged(r.employerId)} onSent={() => setSentAt((s) => ({ ...s, [r.employerId]: Date.now() }))} />
        </div>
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
      caption="Stipend still to receive from employers"
      exportName="Employer stipend"
      storageKey="emp-stipend-v1"
      pageSize={10}
      initialSort={[{ key: "heat", dir: "desc" }, { key: "upcoming", dir: "asc" }]}
      searchText={(r) => `${r.company} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.candidate}`}
      searchPlaceholder="Search company, candidate, email, phone"
      empty={from || to ? "No next payment is due in these dates." : filter === "all" ? "No company owes a stipend right now." : `Nothing ${STIPEND_STATUS_LABEL[filter].toLowerCase()}.`}
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Next payment due" className="inline-flex flex-wrap items-center gap-2 text-sm">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">From</span>
              <DateInput value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="Next payment due from" className={DATE} />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">To</span>
              <DateInput value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="Next payment due to" className={DATE} />
            </label>
            {from || to ? (
              <button type="button" onClick={() => { setFrom(""); setTo(""); }} className={cn("min-h-8 rounded px-2 text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
                Clear dates
              </button>
            ) : null}
          </div>
          <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {pill("all", "All")}
            {STIPEND_STATUSES.map((s) => pill(s, STIPEND_STATUS_LABEL[s]))}
          </div>
          <p role="status" className="nums text-sm text-text-subtle tabular-nums">
            {list.length} next {list.length === 1 ? "payment" : "payments"}{from || to ? " due in range" : ""}:{" "}
            <span className="font-semibold text-foreground">{[due.inr || !due.usd ? m(due.inr, "INR") : "", due.usd ? m(due.usd, "USD") : ""].filter(Boolean).join(" + ")}</span>
          </p>
        </div>
      }
    />
  );
}
