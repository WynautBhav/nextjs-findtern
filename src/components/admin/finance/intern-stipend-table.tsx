"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonLine } from "@/components/admin/person-line";
import { StipendSheetsWindow } from "@/components/admin/finance/stipend-sheets-window";
import { DateInput } from "@/components/admin/date-input";
import { HeatMark } from "@/components/admin/heat/heat-mark";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { BandTag, SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import type { StipendRow } from "@/lib/admin/finance/intern-stipend-load";
import { stipendCalc } from "@/lib/admin/finance/intern-stipend";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const inr2 = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false, decimals: 2 });
const NONE = <span className="text-text-subtle">—</span>;
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

const STATUS: Record<StipendRow["status"], { label: string; tone: StatusTone }> = {
  overdue: { label: "Overdue", tone: "danger" },
  due: { label: "Due today", tone: "warning" },
  queued: { label: "Payout queued", tone: "info" },
  upcoming: { label: "Upcoming", tone: "neutral" },
  paid_up: { label: "Paid up", tone: "success" },
};
const STATUS_ORDER: Record<StipendRow["status"], number> = { overdue: 0, due: 1, queued: 2, upcoming: 3, paid_up: 4 };

/** `3 months / ₹44,062 / ₹15,000` and, under it, what is paid, still payable and forfeited to unpaid leave. */
function LiabilityCell({ r }: { r: StipendRow }) {
  const l = r.liability;
  const whole = Math.max(1, l.initialMinor);
  const paid = Math.min(l.paidMinor, l.adjustedMinor);
  const seg = (v: number) => `${(Math.max(0, v) / whole) * 100}%`;
  return (
    <div className="min-w-[13.5rem]">
      <p className="nums whitespace-nowrap tabular-nums">
        <span className="text-text-subtle">{l.months} {l.months === 1 ? "month" : "months"} / </span>
        <span title="Adjusted total stipend liability">{inr(l.adjustedMinor)}</span>
        <span className="text-text-subtle"> / </span>
        <span className="font-semibold" title="Remaining payable stipend">{inr(l.remainingMinor)}</span>
      </p>
      <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${inr(paid)} paid, ${inr(l.remainingMinor)} still payable${l.deductionsMinor ? `, ${inr(l.deductionsMinor)} forfeited to unpaid leave` : ""}`}>
        <span className="h-full bg-[color:var(--admin-tile)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: seg(paid) }} />
        <span className="h-full bg-[color:var(--admin-bar-tint)]" style={{ width: seg(l.remainingMinor) }} />
        {l.deductionsMinor ? <span className="h-full bg-[repeating-linear-gradient(135deg,var(--admin-hatch)_0_2px,transparent_2px_4px)]" style={{ width: seg(l.deductionsMinor) }} /> : null}
      </div>
      {l.deductionsMinor ? <p className="mt-1 text-xs text-text-subtle nums">{inr(l.deductionsMinor)} forfeited to unpaid leave</p> : null}
    </div>
  );
}

function LogPaymentDialog({ r, onClose, onSaved }: { r: StipendRow; onClose: () => void; onSaved: (msg: string) => void }) {
  const uid = useId();
  const e = r.estimate!;
  const [absent, setAbsent] = useState(String(e.absentHours));
  const [paidOn, setPaidOn] = useState(todayIst());
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const absentHours = Number(absent);
  const calc = useMemo(() => stipendCalc({ monthlyMinor: r.monthlyMinor, workedHours: e.workedHours, absentHours: Number.isFinite(absentHours) ? absentHours : 0, paidLeaveDays: e.paidLeaveDays, hoursPerMonth: e.hoursPerMonth }), [r.monthlyMinor, e.workedHours, e.paidLeaveDays, e.hoursPerMonth, absentHours]);
  const after = { adjusted: r.liability.adjustedMinor - calc.deductionMinor, remaining: Math.max(0, r.liability.adjustedMinor - calc.deductionMinor - r.liability.paidMinor - calc.netMinor) };

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!Number.isFinite(absentHours) || absentHours < 0) return setError("Enter the unpaid absent hours, 0 or more.");
    if (!reference.trim()) return setError("Enter the bank reference.");
    if (calc.netMinor <= 0) return setError("Nothing is payable for this month after the deduction.");
    setBusy(true);
    setError(null);
    try {
      const res = await csrfFetch("/api/admin/billing/stipends", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          internId: r.internId,
          kind: "stipend",
          proposalId: r.proposalId,
          amountMinor: calc.netMinor,
          currency: "INR",
          referenceId: reference.trim(),
          paidOn,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          breakdown: { month: r.nextMonth, monthlyMinor: calc.monthlyMinor, hourlyMinor: calc.hourlyMinor, workedHours: calc.workedHours, absentHours: calc.absentHours, unpaidHours: calc.unpaidHours, deductionMinor: calc.deductionMinor },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "The payment could not be saved.");
      onSaved(`${inr(calc.netMinor)} ${r.purpose?.toLowerCase()} logged for ${r.internName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The payment could not be saved.");
      setBusy(false);
    }
  }

  const line = (label: string, value: React.ReactNode, strong = false) => (
    <div className={cn("flex items-baseline justify-between gap-4 py-1.5", strong && "border-t border-[color:var(--admin-rule)] pt-2.5 font-semibold")}>
      <dt className={strong ? "" : "text-text-subtle"}>{label}</dt>
      <dd className="nums tabular-nums">{value}</dd>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      {/* Two windows in one dialog (one focus trap, one Escape): payment first, the student's timesheets beside it from 1280px and under it on a phone. */}
      <DialogContent showCloseButton={false} className="items-start gap-4 border-0 bg-transparent p-2 shadow-none sm:max-w-[min(72rem,calc(100vw-2rem))] xl:flex">
        <div className="relative grid w-full min-w-0 gap-4 rounded-lg border bg-background p-5 shadow-lg xl:w-[32rem] xl:shrink-0">
        <DialogHeader className="pr-10">
          <DialogTitle className="text-base">Log a payment · {r.purpose}</DialogTitle>
          <DialogDescription asChild>
            <div>
              <PersonLine name={r.internName} email={r.email} phone={r.phone} className="text-sm text-foreground" />
              <span className="mt-1 block">
                {r.companyName}
                {e.window ? ` · ${formatDate(e.window.start)} to ${formatDate(e.window.end)}` : ""}
              </span>
            </div>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          {/* The terms the intern accepted, pre-filled from their offer, beside what the approved timesheet says. */}
          <section aria-label="Offer terms the intern accepted" className="rounded-md border border-[color:var(--admin-rule)] px-3 py-2 text-sm">
            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="text-xs text-text-subtle">From the offer the intern accepted</p>
              <ViewDocButton view={{ label: "Offer as the intern sees it", href: `/offer-preview/${encodeURIComponent(r.proposalId)}`, title: `Offer as ${r.internName} sees it` }} className="text-xs" />
            </div>
            <dl>
              {line("Monthly stipend", inr(r.monthlyMinor))}
              {r.terms ? (
                <>
                  {line("Working week", r.terms.schedule)}
                  {line("Hours booked a month", `${r.terms.hoursPerMonth}h`)}
                  {line("Paid leave a month", `${r.terms.paidLeavesPerMonth} ${r.terms.paidLeavesPerMonth === 1 ? "day" : "days"}`)}
                  {line("Shift", r.terms.shift)}
                </>
              ) : null}
              {line("This month's timesheet", e.approvedDays ? `Approved · ${e.approvedDays} days · ${calc.workedHours}h worked` : SHEET_WAITING[r.sheets.find((x) => e.window && x.start <= e.window.end && x.end >= e.window.start)?.status ?? ""] ?? "Not sent yet")}
            </dl>
          </section>
          {e.approvedDays === 0 ? (
            <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 text-sm">No approved timesheet for this month yet. Check the absent hours before paying.</p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-abs`} className="mb-1 block text-sm font-medium">Absent hours</label>
              <input id={`${uid}-abs`} type="number" min={0} step={0.5} inputMode="decimal" value={absent} onChange={(x) => setAbsent(x.target.value)} className={cn(FIELD, "nums")} disabled={busy} />
            </div>
            <div>
              <span className="mb-1 block text-sm font-medium">Paid leave allowed</span>
              <p className="flex h-10 items-center text-sm nums">{e.paidLeaveDays} {e.paidLeaveDays === 1 ? "day" : "days"} ({calc.paidLeaveHours}h)</p>
            </div>
          </div>
          <dl className="rounded-md border border-[color:var(--admin-rule)] px-3 py-1.5 text-sm">
            {line("Worked hours (approved)", `${calc.workedHours}h`)}
            {line(`Stipend rate (${inr(r.monthlyMinor)} ÷ ${e.hoursPerMonth}h booked)`, `${inr2(calc.hourlyMinor)}/hr`)}
            {line("Unpaid hours", `${calc.unpaidHours}h`)}
            {line("Deduction", calc.deductionMinor ? `− ${inr(calc.deductionMinor)}` : inr(0))}
            {line("Payable now", inr(calc.netMinor), true)}
          </dl>
          <p className="text-xs text-text-subtle nums">
            Liability after this: {r.months} months / {inr(after.adjusted)} / {inr(after.remaining)}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Bank reference</label>
              <input id={`${uid}-ref`} value={reference} onChange={(x) => setReference(x.target.value)} maxLength={64} autoComplete="off" className={FIELD} disabled={busy} />
            </div>
            <div>
              <label htmlFor={`${uid}-date`} className="mb-1 block text-sm font-medium">Paid on</label>
              <DateInput id={`${uid}-date`} max={todayIst()} value={paidOn} onChange={(x) => setPaidOn(x.target.value)} className={FIELD} disabled={busy} required />
            </div>
          </div>
          <div>
            <label htmlFor={`${uid}-note`} className="mb-1 block text-sm font-medium">Note <span className="font-normal text-text-subtle">(optional)</span></label>
            <input id={`${uid}-note`} value={notes} onChange={(x) => setNotes(x.target.value)} maxLength={500} className={FIELD} disabled={busy} />
          </div>
          {r.pendingPayoutId ? <p className="text-xs text-text-subtle">A payout for this month is already queued on Payouts. Logging here records the transfer; cancel the queued one there.</p> : null}
          {error ? <p role="alert" className="text-sm text-danger-700">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline" })}>Cancel</button>
            <button type="submit" disabled={busy} className={buttonClass({ variant: "primary" })}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Log {inr(calc.netMinor)}
            </button>
          </div>
        </form>
        <DialogClose className="absolute top-2.5 right-2.5 grid size-9 place-items-center rounded-md text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden touch:size-11">
          <X aria-hidden className="size-4" />
          <span className="sr-only">Close</span>
        </DialogClose>
        </div>
        <StipendSheetsWindow person={{ name: r.internName, email: r.email, phone: r.phone }} sheets={r.sheets} />
      </DialogContent>
    </Dialog>
  );
}

const NAME_LINK = "font-medium underline-offset-2 hover:underline focus-visible:underline";

/** What Log a payment says when the month has no approved sheet yet: the sheet's own state, so it reads like the timesheet screen. */
const SHEET_WAITING: Record<string, string> = { submitted: "Sent, waiting for the company", draft: "Started, not sent yet", rejected: "Sent back to the intern" };

export function StipendTable({ rows, canWrite, initialQuery }: { rows: StipendRow[]; canWrite: boolean; initialQuery?: string }) {
  const router = useRouter();
  const [logging, setLogging] = useState<StipendRow | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [show, setShow] = useState<"owed" | "all">("owed");
  const list = show === "owed" ? rows.filter((r) => r.nextMonth !== null) : rows;

  const columns: SmartColumn<StipendRow>[] = [
    {
      key: "name",
      header: "Candidate",
      fixed: true,
      sortValue: (r) => r.internName,
      csv: (r) => r.internName,
      cell: (r) => (
        <div className="min-w-[10rem]">
          <Link href={`/admin/interns/${encodeURIComponent(r.internId)}`} className={NAME_LINK}>{r.internName}</Link>
          <p className="text-xs text-text-subtle">{r.companyName}</p>
        </div>
      ),
    },
    { key: "phone", header: "Phone", sortValue: (r) => r.phone, csv: (r) => r.phone ?? "", cell: (r) => (r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{r.phone}</a> : NONE) },
    { key: "heat", header: "Heat", sortValue: (r) => r.heat?.score ?? -1, csv: (r) => r.heat?.score ?? "", cell: (r) => (r.heat ? <HeatMark heat={r.heat} id={r.proposalId} compact /> : NONE) },
    {
      key: "company",
      header: "Company",
      defaultHidden: true,
      sortValue: (r) => r.companyName,
      csv: (r) => `${r.companyName} · ${r.projectName}`,
      cell: (r) => (
        <div className="min-w-[8rem]">
          {r.employerId ? <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}`} className={NAME_LINK}>{r.companyName}</Link> : <p>{r.companyName}</p>}
          <p className="text-xs text-text-subtle">{r.projectName}</p>
        </div>
      ),
    },
    {
      key: "purpose",
      header: "Upcoming payment",
      sortValue: (r) => r.nextDate,
      csv: (r) => r.purpose ?? "All months paid",
      cell: (r) =>
        r.purpose ? (
          <div className="min-w-[8.5rem]">
            <p className="whitespace-nowrap">{r.purpose}</p>
            <p className="text-xs text-text-subtle nums">{r.nextDate ? `Due ${formatDate(r.nextDate)}` : "No date yet"}</p>
          </div>
        ) : (
          <span className="text-text-subtle">All months paid</span>
        ),
    },
    { key: "date", header: "Pay date", defaultHidden: true, sortValue: (r) => r.nextDate, csv: (r) => r.nextDate ?? "", cell: (r) => (r.nextDate ? <span className="nums whitespace-nowrap">{formatDate(r.nextDate)}</span> : NONE) },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      sortValue: (r) => r.estimate?.netMinor ?? null,
      csv: (r) => (r.estimate ? r.estimate.netMinor / 100 : ""),
      cell: (r) =>
        r.estimate ? (
          <div>
            <p>{inr(r.estimate.netMinor)}</p>
            {r.estimate.deductionMinor ? <p className="text-xs text-text-subtle">after {inr(r.estimate.deductionMinor)} leave</p> : null}
          </div>
        ) : (
          NONE
        ),
    },
    { key: "email", header: "Email", defaultHidden: true, sortValue: (r) => r.email, csv: (r) => r.email ?? "", cell: (r) => r.email ?? NONE },
    { key: "paid", header: "Total paid", numeric: true, sortValue: (r) => r.liability.paidMinor, csv: (r) => r.liability.paidMinor / 100, cell: (r) => <span className="nums">{inr(r.liability.paidMinor)}</span> },
    { key: "liability", header: "Liability", sortValue: (r) => r.liability.remainingMinor, csv: (r) => `${r.liability.months} months / ${r.liability.adjustedMinor / 100} / ${r.liability.remainingMinor / 100} remaining`, cell: (r) => <LiabilityCell r={r} /> },
    { key: "status", header: "Status", sortValue: (r) => STATUS_ORDER[r.status], csv: (r) => STATUS[r.status].label, cell: (r) => <StatusBadge tone={STATUS[r.status].tone} label={STATUS[r.status].label} /> },
    { key: "band", header: "Band", sortValue: (r) => r.score, csv: (r) => r.score ?? "", cell: (r) => <BandTag band={r.band} score={r.score} /> },
    { key: "last", header: "Last paid", numeric: true, defaultHidden: true, sortValue: (r) => r.lastPaid?.paidAt ?? null, csv: (r) => (r.lastPaid ? `${r.lastPaid.amountMinor / 100} on ${r.lastPaid.paidAt?.slice(0, 10) ?? ""}` : ""), cell: (r) => (r.lastPaid ? <div><p>{inr(r.lastPaid.amountMinor)}</p><p className="text-xs text-text-subtle">{r.lastPaid.paidAt ? formatDate(r.lastPaid.paidAt) : ""}</p></div> : NONE) },
    {
      key: "action",
      header: "Actions",
      fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r: StipendRow) => (
        <div className="flex flex-col items-start gap-1.5">
          {canWrite && r.nextMonth && r.estimate ? (
            <button type="button" onClick={() => { setSaved(null); setLogging(r); }} className={cn(buttonClass({ variant: "outline", size: "sm" }), "whitespace-nowrap")}>
              Log a payment
            </button>
          ) : null}
          <ViewDocButton view={{ label: "View offer", href: `/api/admin/proposals/${encodeURIComponent(r.proposalId)}/pdf?inline=1`, title: `Offer · ${r.internName} · ${r.companyName}` }} className="whitespace-nowrap text-xs" />
          <ViewDocButton view={{ label: "As the intern sees it", href: `/offer-preview/${encodeURIComponent(r.proposalId)}`, title: `Offer as ${r.internName} sees it` }} className="whitespace-nowrap text-xs" />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-2">
      {saved ? <p role="status" className="text-sm text-text-subtle">{saved}</p> : null}
      <SmartTable
        columns={columns}
        rows={list}
        rowKey={(r) => r.proposalId}
        caption="Stipend by internship"
        exportName="Stipend"
        storageKey="intern-stipend"
        initialSort={[{ key: "heat", dir: "desc" }, { key: "purpose", dir: "asc" }]}
        searchText={(r) => `${r.internName} ${r.email ?? ""} ${r.companyName} ${r.projectName}`}
        searchPlaceholder="Search candidate, company, project"
        initialQuery={initialQuery}
        empty={show === "owed" ? "No stipend is owed right now." : "No internship carries a stipend yet."}
        toolbar={
          <div role="group" aria-label="Show" className="inline-flex rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {(["owed", "all"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cn("min-h-8 rounded px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", show === k ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
                {k === "owed" ? "Months owed" : "All internships"}
              </button>
            ))}
          </div>
        }
      />
      {logging ? (
        <LogPaymentDialog
          r={logging}
          onClose={() => setLogging(null)}
          onSaved={(msg) => {
            setLogging(null);
            setSaved(msg);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
