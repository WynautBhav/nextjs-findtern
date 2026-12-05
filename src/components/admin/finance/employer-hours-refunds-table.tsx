"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { BandTag, SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { CycleBar } from "@/components/admin/finance/cycle-bar";
import { StipendSheetsWindow } from "@/components/admin/finance/stipend-sheets-window";
import { useConfirm } from "@/components/app/use-confirm";
import { cycleSheet } from "@/lib/admin/finance/employer-stipend";
import type { SheetView } from "@/lib/admin/finance/stipend-sheets";
import { useReturnFocus } from "@/components/ui/return-focus";
import { CASE_TONE, DateCell, RecordDialog } from "@/components/admin/finance/employer-refunds-table";
import { ReferenceCell } from "@/components/admin/finance/intern-refunds-table";
import { CASE_LIST_STATE, EMP_REFUND_KIND_LABEL, EMP_REFUND_STATUS_LABEL, type RefundCase } from "@/lib/admin/finance/employer-refund-cases";
import { hoursRefund, type HoursPlan, type HoursRefundRow, type HoursState } from "@/lib/admin/finance/employer-hours-refund";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const h = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;
const day = (iso: string) => formatDate(`${iso}T06:00:00Z`);

export const HOURS_STATE_LABEL: Record<HoursState, string> = { refund: "To refund", if_ended: "If ended now", waiting: "Timesheet pending", none: "No refund required", not_paid: "Month not paid", refunded: "Refunded", not_started: "Not started" };
const TONE: Record<HoursState, StatusTone> = { refund: "warning", if_ended: "info", waiting: "info", none: "neutral", not_paid: "neutral", refunded: "success", not_started: "neutral" };
const STATES: HoursState[] = ["refund", "if_ended", "waiting", "none", "not_paid", "refunded", "not_started"];
type Filter = "all" | HoursState;

/** One list (owner, 5 Dec 2026): a hire's month of hours, or a payment case (paid twice, wrong amount, not hired, unused hours of an earlier month, a refunded order). */
type CaseRow = { case: RefundCase };
type Row = HoursRefundRow | CaseRow;
const isCase = (r: Row): r is CaseRow => "case" in r;
const stateOf = (r: Row): HoursState => (isCase(r) ? CASE_LIST_STATE[r.case.status] : r.state);
const keyOf = (r: Row) => (isCase(r) ? r.case.key : r.proposalId);

/** An hours column on the one list: a case row shows `c` in it (blank when the column means nothing for a case). */
function lift(col: SmartColumn<HoursRefundRow>, c?: Partial<Pick<SmartColumn<RefundCase>, "cell" | "sortValue" | "csv">>): SmartColumn<Row> {
  return {
    ...col,
    cell: (r) => (isCase(r) ? (c?.cell ? c.cell(r.case) : NONE) : col.cell(r)),
    sortValue: col.sortValue ? (r) => (isCase(r) ? (c?.sortValue?.(r.case) ?? null) : col.sortValue!(r)) : undefined,
    csv: col.csv ? (r) => (isCase(r) ? (c?.csv?.(r.case) ?? "") : col.csv!(r)) : undefined,
  };
}

function toMinor(text: string): number | null {
  const t = text.replace(/[,\s₹$]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
const asText = (minor: number) => (minor / 100).toFixed(minor % 100 ? 2 : 0);

/**
 * The signature detail: the month's hours as one 4px line. Worked fills it, paid leave follows in a lighter tone, and the
 * gap left is the shortfall the company paid for and did not get, the part a refund gives back.
 */
function HoursLine({ r }: { r: HoursRefundRow }) {
  if (!(r.expectedHours > 0)) return null;
  const w = Math.min(100, (r.workedHours / r.expectedHours) * 100);
  const l = Math.min(100 - w, (r.paidLeaveHours / r.expectedHours) * 100);
  const short = r.balanceHours > 0;
  return (
    <div className="mt-1.5 flex h-1 w-28 overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${h(r.workedHours)} worked and ${h(r.paidLeaveHours)} paid leave of ${h(r.expectedHours)} expected`}>
      <span className="h-full bg-[color:var(--admin-tile)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${w}%` }} />
      <span className="h-full bg-[color:var(--admin-tile)] opacity-40 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${l}%` }} />
      {short ? <span className="h-full flex-1 bg-warning/70" /> : null}
    </div>
  );
}

type Send = { proposalId: string; month: number; amountMinor: number; referenceId: string; endContract: boolean; reason: string };
async function post(body: Send): Promise<string | null> {
  const res = await csrfFetch("/api/admin/finance/employers/refunds", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return "Couldn't reach the server. Try again.";
  if (res.ok) return null;
  if (res.status === 403) return "You need permission to change transactions.";
  const out = (await res.json().catch(() => null)) as { error?: string } | null;
  return out?.error ?? "Could not save.";
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-md border border-[color:var(--admin-rule)] px-3 py-2.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-text-subtle">{k}</dt>
          <dd className="nums min-w-0 text-right font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function AmountField({ id, currency, value, onChange, cap, disabled, autoFocus }: { id: string; currency: string; value: string; onChange: (v: string) => void; cap: number; disabled: boolean; autoFocus?: boolean }) {
  const minor = toMinor(value);
  const err = value && (minor == null ? "Enter a plain amount." : minor > cap ? `At most ${m(cap, currency)}, what is left to refund.` : null);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">Amount ({currency === "USD" ? "$" : "₹"})</label>
      <input id={id} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(err)} aria-describedby={`${id}-hint`} className={cn(FIELD, "nums")} disabled={disabled} autoFocus={autoFocus} />
      <p id={`${id}-hint`} className={cn("mt-1 text-xs", err ? "text-danger" : "text-text-subtle")}>{err || "Pre-filled from the hours above. Change it only if you agreed otherwise."}</p>
    </div>
  );
}

/** The math behind the pre-filled amount, as one receipt: each line, then the refundable total under a rule. */
function Breakdown({ r }: { r: HoursRefundRow }) {
  const up = r.plan === "upfront";
  const lines: [string, string][] = [
    [up ? `Estimated hours · ${r.months} ${r.months === 1 ? "month" : "months"}` : "Estimated hours", h(r.expectedHours)],
    ...(!up ? ([[`Fixed offs (timesheet)${r.weeklyOffDays ? ` · ${r.weeklyOffDays} weekly offs not counted` : ""}`, r.fixedOffHours ? `− ${h(r.fixedOffHours)}` : "0 h"]] as [string, string][]) : []),
    ["Worked, approved", `− ${h(r.workedHours)}`],
    ...(r.promoCode && r.listMinor != null ? ([[`Paid after ${r.promoCode}`, `${m(r.listMinor, r.currency)} − ${m(r.promoMinor, r.currency)} = ${m(r.paidMinor ?? 0, r.currency)}`]] as [string, string][]) : []),
    ...(!up ? ([[`Paid leave unused${r.paidLeaveHours ? ` · ${r.paidLeaveLeftDays} ${r.paidLeaveLeftDays === 1 ? "day" : "days"}` : ""}`, r.paidLeaveHours ? `− ${h(r.paidLeaveHours)}` : "0 h"]] as [string, string][]) : []),
  ];
  return (
    <section aria-label="How the amount is worked out" className="rounded-md border border-[color:var(--admin-rule)] text-sm">
      <dl className="space-y-1.5 px-3 py-2.5">
        {lines.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="text-text-subtle">{k}</dt>
            <dd className="nums shrink-0 font-medium">{v}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 border-t border-dashed border-[color:var(--admin-rule)] pt-1.5">
          <dt className="text-text-subtle">Hours to refund × rate</dt>
          <dd className="nums shrink-0 font-medium">{h(Math.max(0, r.balanceHours))} × {m(r.rateMinor, r.currency)}</dd>
        </div>
      </dl>
      <div className="flex items-baseline justify-between gap-4 rounded-b-md bg-[color:var(--admin-panel-2)] px-3 py-2.5">
        <span className="font-medium">Refundable</span>
        <span className="nums text-base font-semibold">{m(r.refundMinor, r.currency)}</span>
      </div>
      <p className="px-3 pt-2 pb-2.5 text-xs text-text-subtle">
        Rate = what was paid{r.promoCode ? " after the promo code" : ""} ÷ estimated hours.{up ? " Paid upfront: no paid leave counted." : ""}
        {up && r.refundCapMinor < (r.paidMinor ?? 0) ? ` ${m((r.paidMinor ?? 0) - r.refundCapMinor, r.currency)} already given back.` : ""}
      </p>
    </section>
  );
}

/**
 * Log refund (owner brief v2): employer, offer and candidate as read, the amount pre-filled with its math, the payment
 * reference. Monthly: Refund or Cancel. Paid upfront: Refund, Refund & end contract (no further months bill), or Cancel.
 */
function LogDialog({ r, onClose, onSaved }: { r: HoursRefundRow; onClose: () => void; onSaved: (t: string) => void }) {
  const uid = useId();
  const up = r.plan === "upfront";
  const [amount, setAmount] = useState(asText(r.refundMinor));
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"refund" | "end" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  async function submit(end: boolean) {
    const minor = toMinor(amount);
    if (minor == null || minor <= 0) return setError("Enter an amount above zero.");
    if (minor > r.refundCapMinor) return setError(`At most ${m(r.refundCapMinor, r.currency)}.`);
    if (!reference.trim()) return setError("Enter the reference ID.");
    if (end && reason.trim().length < 3) return setError("Give a reason for ending the contract.");
    if (end && !(await ask({ title: `End ${r.candidate}'s contract?`, body: `${m(minor, r.currency)} is refunded to ${r.company} and no further months are billed. This cannot be undone here.`, confirmLabel: "Refund & end contract", destructive: true }))) return;
    setBusy(end ? "end" : "refund");
    setError(null);
    const e = await post({ proposalId: r.proposalId, month: r.month!, amountMinor: minor, referenceId: reference.trim(), endContract: end, reason: end ? reason.trim() : "" });
    setBusy(null);
    if (e) return setError(e);
    onSaved(end ? `${r.candidate}'s contract with ${r.company} ended, ${m(minor, r.currency)} refunded.` : `${m(minor, r.currency)} refund to ${r.company} recorded.`);
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-x-hidden overflow-y-auto sm:max-w-lg">
        {dialog}
        <DialogHeader>
          <DialogTitle>Log refund</DialogTitle>
          <DialogDescription>{up ? `Fully paid upfront · ${r.months} ${r.months === 1 ? "month" : "months"}` : `Partially paid, monthly · month ${r.month} of ${r.months}`}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); void submit(false); }} className="min-w-0 space-y-4" noValidate>
          <Facts items={[["Employer / company", r.company], ["Refund against offer", r.role], ["Candidate", r.candidate]]} />
          <Breakdown r={r} />
          <AmountField id={`${uid}-amt`} currency={r.currency} value={amount} onChange={setAmount} cap={r.refundCapMinor} disabled={busy !== null} autoFocus />
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Reference ID</label>
            <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} placeholder="UTR or transaction ID" className={cn(FIELD, "font-mono")} disabled={busy !== null} />
          </div>
          {up ? (
            <div>
              <label htmlFor={`${uid}-why`} className="mb-1 block text-sm font-medium">Reason <span className="font-normal text-text-subtle">(to end the contract)</span></label>
              <input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" placeholder="Why the contract ends" className={FIELD} disabled={busy !== null} />
            </div>
          ) : null}
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter className="flex-wrap gap-2 sm:justify-end">
            <button type="button" onClick={onClose} disabled={busy !== null} className={cn(buttonClass({ variant: "outline" }), "sm:mr-auto")}>Cancel</button>
            {up ? (
              <button type="button" onClick={() => void submit(true)} disabled={busy !== null} className={buttonClass({ variant: "dark" })}>
                {busy === "end" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                Refund & end contract
              </button>
            ) : null}
            <button type="submit" disabled={busy !== null} className={buttonClass({ variant: "primary" })}>
              {busy === "refund" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Refund
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The Timesheet entry: the period's sheet opens in a window over the list, as on the Stipend tab (other sheets folded). */
function SheetsCell({ r, sheets }: { r: HoursRefundRow; sheets: SheetView[] }) {
  const [open, setOpen] = useState(false);
  const focus = useReturnFocus();
  const pick = cycleSheet(sheets, r.plan === "monthly" ? r.period : null);
  const sub = r.plan === "upfront" ? `Whole contract · ${r.months} ${r.months === 1 ? "month" : "months"}` : r.period ? `Month ${r.month} · ${day(r.period.start)} to ${day(r.period.end)}` : null;
  return (
    <div className="whitespace-nowrap">
      {pick ? (
        <button type="button" onClick={() => { focus.remember(); setOpen(true); }} className={cn("rounded-sm text-left underline decoration-ink-300 underline-offset-4 hover:decoration-current", FOCUS)}>
          {r.timesheet}
        </button>
      ) : (
        <p className="text-text-subtle">{r.timesheet}</p>
      )}
      {sub ? <p className="text-xs text-text-subtle nums">{sub}</p> : null}
      {open && pick ? (
        <Dialog open onOpenChange={(o) => { setOpen(o); if (!o) focus.restore(); }}>
          <DialogContent showCloseButton={false} className="border-0 bg-transparent p-2 shadow-none sm:max-w-2xl">
            <DialogTitle className="sr-only">Timesheets of {r.candidate}</DialogTitle>
            <StipendSheetsWindow person={{ name: `${r.candidate} · ${r.company}`, email: r.email, phone: r.phone }} sheets={sheets} closeLabel="Close" openId={pick.sheet.id} openLabel={pick.forPayout && r.month ? `Month ${r.month}` : "Latest approved"} />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Sketch 2: Add a manual refund. Type the company, pick the engagement, the hours fill in, then Refund only or Refund & end contract. */
function ManualDialog({ rows, onClose, onSaved }: { rows: HoursRefundRow[]; onClose: () => void; onSaved: (t: string) => void }) {
  const uid = useId();
  // One label per company; two companies of the same name are told apart by email.
  const companies = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; email: string | null }>();
    for (const r of rows) if (r.month != null && !byId.has(r.employerId)) byId.set(r.employerId, { id: r.employerId, name: r.company, email: r.email });
    const list = [...byId.values()];
    const dupes = new Set(list.map((c) => c.name.toLowerCase()).filter((n, i, a) => a.indexOf(n) !== i));
    return list.map((c) => ({ ...c, label: dupes.has(c.name.toLowerCase()) && c.email ? `${c.name} · ${c.email}` : c.name })).sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);
  const [companyText, setCompanyText] = useState("");
  const company = companies.find((c) => c.label.toLowerCase() === companyText.trim().toLowerCase()) ?? null;
  const engagements = company ? rows.filter((r) => r.employerId === company.id && r.month != null) : [];
  const [pick, setPick] = useState("");
  const r = engagements.find((e) => e.proposalId === pick) ?? (engagements.length === 1 ? engagements[0] : null);
  const [amount, setAmount] = useState<string | null>(null);
  const [picked, setPicked] = useState<"refund" | "end">("refund");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paid = r ? (r.paidMinor == null ? null : r.refundCapMinor) : null;
  const done = r?.state === "refunded";
  // Refund only waits for the month's timesheets; ending the contract can settle the month now.
  const pending = r?.state === "waiting";
  const canRefund = paid != null && !done;
  // Nothing to refund (no stipend paid, or already refunded): ending the contract is the only choice, so it is the one selected.
  const mode = canRefund ? picked : "end";
  const setMode = setPicked;
  const shown = amount ?? (r && canRefund ? asText(Math.min(paid!, hoursRefund({ expectedHours: r.expectedHours, fixedOffHours: r.fixedOffHours, workedHours: r.workedHours, paidLeaveHours: r.paidLeaveHours, paidMinor: r.paidMinor }).refundMinor)) : "");

  async function submit() {
    if (!r) return setError("Pick a company and an engagement.");
    const minor = canRefund ? toMinor(shown || "0") : 0;
    if (minor == null) return setError("Enter a plain amount.");
    if (canRefund && minor > paid!) return setError(`At most ${m(paid!, r.currency)}.`);
    if (mode === "refund" && pending) return setError("This month's timesheets are not all approved yet.");
    if (mode === "refund" && !(minor > 0)) return setError(canRefund ? "Enter an amount above zero." : done ? "This month was already refunded." : "This month is not paid, so there is nothing to refund.");
    if (minor > 0 && !reference.trim()) return setError("Enter the payment ID.");
    if (mode === "end" && reason.trim().length < 3) return setError("Give a reason for ending the contract.");
    setBusy(true);
    setError(null);
    const e = await post({ proposalId: r.proposalId, month: r.month!, amountMinor: minor, referenceId: reference.trim(), endContract: mode === "end", reason: mode === "end" ? reason.trim() : "" });
    setBusy(false);
    if (e) return setError(e);
    onSaved(mode === "end" ? `${r.candidate}'s contract with ${r.company} ended${minor > 0 ? `, ${m(minor, r.currency)} refunded` : ""}.` : `${m(minor, r.currency)} refund to ${r.company} recorded.`);
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a manual refund</DialogTitle>
          <DialogDescription>For the current month of a running internship.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-4" noValidate>
          <div>
            <label htmlFor={`${uid}-co`} className="mb-1 block text-sm font-medium">Company name</label>
            <input id={`${uid}-co`} list={`${uid}-cos`} value={companyText} onChange={(e) => { setCompanyText(e.target.value); setPick(""); setAmount(null); }} autoComplete="off" placeholder="Start typing a company" className={FIELD} disabled={busy} autoFocus aria-describedby={`${uid}-co-hint`} />
            <datalist id={`${uid}-cos`}>
              {companies.map((c) => <option key={c.id} value={c.label} />)}
            </datalist>
            <p id={`${uid}-co-hint`} className="mt-1 text-xs text-text-subtle">{companyText && !company ? "Pick a company from the list." : company ? `${engagements.length} active ${engagements.length === 1 ? "engagement" : "engagements"}` : `${companies.length} companies with running internships`}</p>
          </div>
          <div>
            <label htmlFor={`${uid}-eng`} className="mb-1 block text-sm font-medium">Active engagement</label>
            <select id={`${uid}-eng`} value={r?.proposalId ?? ""} onChange={(e) => { setPick(e.target.value); setAmount(null); }} className={FIELD} disabled={busy || !company}>
              {engagements.length !== 1 ? <option value="">{company ? "Select a candidate" : "Pick a company first"}</option> : null}
              {engagements.map((e) => <option key={e.proposalId} value={e.proposalId}>{e.candidate} · {e.role}</option>)}
            </select>
          </div>
          {r ? (
            <>
              <Facts
                items={[
                  [r.plan === "upfront" ? "Stipend paid upfront" : "Stipend paid last month", r.paidMinor != null ? m(r.paidMinor, r.currency) : "None"],
                  ["Expected working hours", h(r.expectedHours)],
                  ...(r.fixedOffHours > 0 ? ([["Fixed offs", h(r.fixedOffHours)]] as [string, string][]) : []),
                  ["Hours worked", `${h(r.workedHours)}${r.timesheet === "Approved" ? "" : ` (${r.timesheet.toLowerCase()})`}`],
                  ...(r.paidLeaveHours > 0 ? ([["Paid leave unused", h(r.paidLeaveHours)]] as [string, string][]) : []),
                  ["Refund", r.rateMinor > 0 ? `${h(Math.max(0, r.balanceHours))} × ${m(r.rateMinor, r.currency)}` : "—"],
                ]}
              />
              {pending ? <p className="text-sm text-text-subtle">Timesheets not all approved yet: refund after approval, or end the contract now.</p> : null}
              {canRefund ? <AmountField id={`${uid}-amt`} currency={r.currency} value={shown} onChange={setAmount} cap={paid!} disabled={busy} /> : <p className="text-sm text-text-subtle">{done ? (r.plan === "upfront" ? "Already refunded. You can still end the contract." : "This month was already refunded. You can still end the contract.") : r.plan === "upfront" ? "No stipend was paid on this contract, so there is nothing to refund. You can only end the contract." : "This month's stipend is not paid, so there is nothing to refund. You can only end the contract."}</p>}
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">What to do</legend>
                <div role="radiogroup" className="grid grid-cols-2 gap-2">
                  {(["refund", "end"] as const).map((k) => (
                    <label key={k} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50", mode === k ? "border-foreground bg-[color:var(--admin-panel-2)] font-medium" : "border-[color:var(--admin-rule)] text-text-subtle hover:text-foreground")}>
                      <input type="radio" name={`${uid}-mode`} value={k} checked={mode === k} onChange={() => setMode(k)} className="size-4 accent-[color:var(--color-primary)]" disabled={busy || (k === "refund" && !canRefund)} />
                      {k === "refund" ? "Refund only" : "Refund & end contract"}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Payment ID{mode === "end" && !canRefund ? " (none to refund)" : ""}</label>
                <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} placeholder="UTR, UPI or Razorpay refund ID" className={cn(FIELD, "font-mono")} disabled={busy || (mode === "end" && !canRefund)} />
              </div>
              {mode === "end" ? (
                <div>
                  <label htmlFor={`${uid}-why`} className="mb-1 block text-sm font-medium">Reason</label>
                  <input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" placeholder="Why the contract ends" className={FIELD} disabled={busy} />
                  <p className="mt-1 text-xs text-text-subtle">No further months will be billed.</p>
                </div>
              ) : null}
            </>
          ) : null}
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter className="gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline" })}>Cancel</button>
            <button type="submit" disabled={busy || !r} className={buttonClass({ variant: mode === "end" ? "dark" : "primary" })}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              {mode === "end" ? (canRefund && toMinor(shown || "0") ? "End & refund" : "End contract") : "Refund"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Billing › Employers › Refunds (owner sketch, 4 Dec 2026): each running internship's current month, hours against what was paid, and the refund. */
export function EmployerHoursRefundsTable({ rows, cases = [], sheets = {}, canWrite, today }: { rows: HoursRefundRow[]; cases?: RefundCase[]; sheets?: Record<string, SheetView[]>; canWrite: boolean; today: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [paidBy, setPaidBy] = useState<"all" | HoursPlan>("all");
  const [open, setOpen] = useState<HoursRefundRow | "manual" | null>(null);
  const [openCase, setOpenCase] = useState<RefundCase | null>(null);
  const all = useMemo<Row[]>(() => [...rows, ...cases.map((c) => ({ case: c }))], [rows, cases]);
  const [saved, setSaved] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const focus = useReturnFocus();
  // Paid-type first, then status: each pill counts the rows it would show with the other filter kept. A case has no
  // paid type, so it is under All only.
  const byPlan = useMemo(() => (paidBy === "all" ? all : all.filter((r) => !isCase(r) && r.plan === paidBy)), [all, paidBy]);
  const counts = useMemo(() => {
    const c = { all: byPlan.length } as Record<Filter, number>;
    for (const s of STATES) c[s] = 0;
    for (const r of byPlan) c[stateOf(r)] += 1;
    return c;
  }, [byPlan]);
  const planCounts = useMemo(() => {
    const inState = filter === "all" ? all : all.filter((r) => stateOf(r) === filter);
    const plan = (p: HoursPlan) => inState.filter((r) => !isCase(r) && r.plan === p).length;
    return { all: inState.length, monthly: plan("monthly"), upfront: plan("upfront") };
  }, [all, filter]);
  const list = filter === "all" ? byPlan : byPlan.filter((r) => stateOf(r) === filter);
  const close = () => { setOpen(null); setOpenCase(null); focus.restore(); };
  const done = (text: string, key: string | null) => {
    close();
    setSaved(text);
    if (key) {
      setFlash(key);
      window.setTimeout(() => setFlash((f) => (f === key ? null : f)), 1400);
    }
    router.refresh();
  };

  const hoursColumns: SmartColumn<HoursRefundRow>[] = [
    {
      key: "company", header: "Company name", fixed: true, sortValue: (r) => r.company, csv: (r) => r.company,
      cell: (r) => <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className="block max-w-[12rem] truncate font-medium underline-offset-2 hover:underline focus-visible:underline" title={r.company}>{r.company}</Link>,
    },
    { key: "fpoc", header: "FPOC name", sortValue: (r) => r.fpoc, csv: (r) => r.fpoc ?? "", cell: (r) => (r.fpoc ? <span className="block max-w-[10rem] truncate" title={r.fpoc}>{r.fpoc}</span> : NONE) },
    { key: "phone", header: "Phone", csv: (r) => r.phone ?? "", cell: (r) => (r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{r.phone}</a> : NONE) },
    { key: "email", header: "Email", csv: (r) => r.email ?? "", cell: (r) => (r.email ? <a href={`mailto:${r.email}`} className="block max-w-[13rem] truncate hover:underline" title={r.email}>{r.email}</a> : NONE) },
    {
      key: "offer", header: "Offer letter", sortValue: (r) => r.role, csv: (r) => r.role,
      cell: (r) => (
        // The Stipend tab's Offer entry: the whole block opens the proposal exactly as the company sent it to the candidate.
        <ViewDocButton
          view={{ label: "View offer", href: `/offer-preview/${encodeURIComponent(r.proposalId)}?as=employer`, title: `Offer ${r.company} sent to ${r.candidate}` }}
          className="group -m-1.5 block min-w-[8rem] max-w-[13rem] rounded-md p-1.5 text-left font-normal transition-colors hover:bg-[color:var(--admin-panel-2)] hover:no-underline motion-reduce:transition-none"
        >
          <span className="block truncate font-medium" title={r.role}>{r.role}</span>
          <span className="mt-0.5 block text-xs font-medium whitespace-nowrap underline-offset-4 group-hover:underline">View offer</span>
        </ViewDocButton>
      ),
    },
    {
      key: "candidate", header: "Candidate", sortValue: (r) => r.candidate, csv: (r) => r.candidate,
      cell: (r) =>
        r.internId ? (
          <ViewDocButton view={{ label: r.candidate, href: `/admin/interns/${encodeURIComponent(r.internId)}`, title: r.candidate }} className="block max-w-[10rem] truncate text-left whitespace-nowrap">
            <span className="block max-w-[10rem] truncate" title={r.candidate}>{r.candidate}</span>
          </ViewDocButton>
        ) : (
          <span>{r.candidate}</span>
        ),
    },
    { key: "band", header: "Band", sortValue: (r) => r.score, csv: (r) => r.band ?? "", cell: (r) => <BandTag band={r.bandKey} score={r.score} /> },
    {
      key: "timesheet", header: "Timesheet", sortValue: (r) => r.timesheet, csv: (r) => `${r.timesheet}${r.period ? ` ${r.period.start} to ${r.period.end}` : ""}`,
      cell: (r) => <SheetsCell r={r} sheets={sheets[r.proposalId] ?? []} />,
    },
    {
      key: "paid", header: "Paid month", numeric: true, sortValue: (r) => r.paidMinor,
      csv: (r) => (r.paidMinor == null ? "Not paid" : `${r.plan === "upfront" ? `Upfront ${r.months} months` : `Month ${r.month}`}: ${r.currency} ${r.paidMinor / 100}`),
      cell: (r) =>
        r.paidMinor == null ? (
          <span className="text-text-subtle">Not paid</span>
        ) : (
          <div className="whitespace-nowrap">
            <p className="nums">
              {r.promoMinor > 0 && r.listMinor != null ? <s className="mr-1.5 text-text-subtle">{m(r.listMinor, r.currency)}</s> : null}
              <span className={cn(r.promoMinor > 0 && "font-semibold")}>{m(r.paidMinor, r.currency)}</span>
            </p>
            <p className="text-xs text-text-subtle nums">{r.plan === "upfront" ? `Upfront · ${r.months} ${r.months === 1 ? "month" : "months"}` : `Month ${r.month} of ${r.months}`}</p>
          </div>
        ),
    },
    {
      key: "promo", header: "Promo code", sortValue: (r) => r.promoMinor || null,
      csv: (r) => (r.promoCode ? `${r.promoCode} −${r.currency} ${r.promoMinor / 100}` : ""),
      cell: (r) =>
        r.promoCode ? (
          <div className="whitespace-nowrap">
            <p className="font-mono text-sm font-medium">{r.promoCode}</p>
            <p className="text-xs text-success nums">− {m(r.promoMinor, r.currency)} off the stipend</p>
          </div>
        ) : (
          NONE
        ),
    },
    {
      key: "cycle", header: "Payment cycle", sortValue: (r) => r.cycle.remainingMinor,
      csv: (r) => `${r.cycle.paidInFull ? "Fully paid" : `${r.cycle.paidMonths} of ${r.cycle.months} months paid`}: ${r.currency} ${r.cycle.receivedMinor / 100} of ${r.cycle.totalMinor / 100}, ${r.cycle.remainingMinor / 100} to come`,
      cell: (r) => (
        <div className="min-w-max">
          <CycleBar months={r.cycle.months} totalMinor={r.cycle.totalMinor} receivedMinor={r.cycle.receivedMinor} remainingMinor={r.cycle.remainingMinor} currency={r.currency} />
          <p className="mt-1 text-xs text-text-subtle nums">{r.cycle.paidInFull ? "Fully paid upfront" : `Partially paid · ${r.cycle.paidMonths} of ${r.cycle.months} months`}</p>
        </div>
      ),
    },
    { key: "expected", header: "Expected working hours", numeric: true, defaultHidden: true, sortValue: (r) => r.expectedHours, csv: (r) => String(r.expectedHours), cell: (r) => <span className="nums">{h(r.expectedHours)}</span> },
    {
      key: "fixedoff", header: "Fixed offs", numeric: true, sortValue: (r) => r.fixedOffHours,
      csv: (r) => (r.plan === "upfront" ? "Not counted (upfront)" : `${r.fixedOffHours} h on working days; ${r.weeklyOffDays} weekly offs not counted`),
      cell: (r) =>
        r.plan === "upfront" ? (
          <span className="text-text-subtle">Not counted</span>
        ) : (
          <div className="whitespace-nowrap">
            <p className="nums">{h(r.fixedOffHours)}</p>
            <p className="text-xs text-text-subtle nums">{r.month == null ? "From the timesheet" : `${r.fixedOffHours / 8} ${r.fixedOffHours === 8 ? "day" : "days"} on working days${r.weeklyOffDays ? ` · ${r.weeklyOffDays} weekly offs not counted` : ""}`}</p>
          </div>
        ),
    },
    { key: "worked", header: "No. of hours worked", numeric: true, defaultHidden: true, sortValue: (r) => r.workedHours, csv: (r) => String(r.workedHours), cell: (r) => <span className="nums">{h(r.workedHours)}</span> },
    {
      key: "leave", header: "Paid leave unused", numeric: true, defaultHidden: true, sortValue: (r) => r.paidLeaveHours, csv: (r) => (r.plan === "upfront" ? "Not counted (upfront)" : `${r.paidLeaveHours} h, ${r.paidLeaveLeftDays} of ${r.paidLeaveDays} days left`),
      cell: (r) =>
        r.plan === "upfront" ? (
          <span className="text-text-subtle">Not counted</span>
        ) : (
          <div className="whitespace-nowrap">
            <p className="nums">{h(r.paidLeaveHours)}</p>
            <p className="text-xs text-text-subtle nums">{r.paidLeaveDays ? `${r.paidLeaveLeftDays} of ${r.paidLeaveDays} ${r.paidLeaveDays === 1 ? "day" : "days"} left` : "None allowed"}</p>
          </div>
        ),
    },
    {
      key: "balance", header: "Balance", numeric: true, defaultHidden: true, sortValue: (r) => r.balanceHours, csv: (r) => (r.balanceHours > 0 ? String(r.balanceHours) : "No refund required"),
      cell: (r) => (
        <div className="flex flex-col items-end whitespace-nowrap">
          {r.month == null ? NONE : r.balanceHours > 0 ? <p className="nums font-medium">{h(r.balanceHours)}</p> : <p className="text-text-subtle">No refund required</p>}
          {r.month != null ? <HoursLine r={r} /> : null}
        </div>
      ),
    },
    {
      key: "refund", header: "Refundable", numeric: true, fixed: true, sortValue: (r) => r.refundMinor, csv: (r) => (r.refundMinor ? `${r.currency} ${r.refundMinor / 100}` : HOURS_STATE_LABEL[r.state]),
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => (
        <div className={cn("flex flex-col items-end gap-1 rounded-md transition-colors duration-700 motion-reduce:transition-none", flash === r.proposalId && "bg-success-soft")}>
          {r.state === "refund" || r.state === "if_ended" ? (
            <>
              {r.state === "if_ended" ? <p className="text-xs whitespace-nowrap text-text-subtle">If ended now</p> : null}
              <p className="nums whitespace-nowrap font-medium">{m(r.refundMinor, r.currency)}</p>
              <p className="text-xs whitespace-nowrap text-text-subtle nums">{h(Math.max(0, r.balanceHours))} × {m(r.rateMinor, r.currency)}</p>
              {canWrite ? (
                <button type="button" onClick={() => { focus.remember(); setSaved(null); setOpen(r); }} className={cn(buttonClass({ variant: "primary", size: "sm" }), "whitespace-nowrap")}>
                  Log refund
                </button>
              ) : null}
            </>
          ) : (
            <StatusBadge tone={TONE[r.state]} label={HOURS_STATE_LABEL[r.state]} />
          )}
        </div>
      ),
    },
  ];

  const byKey = new Map(hoursColumns.map((c) => [c.key, c]));
  const col = (key: string, c?: Parameters<typeof lift>[1]) => lift(byKey.get(key)!, c);
  const money = (minor: number | null, cur: string) => (minor == null ? <span className="text-text-subtle">Unknown</span> : <span className="nums whitespace-nowrap">{m(minor, cur)}</span>);
  const columns: SmartColumn<Row>[] = [
    col("company", { cell: (c) => <Link href={`/admin/companies/${encodeURIComponent(c.employerId)}?tab=payments`} className="block max-w-[12rem] truncate font-medium underline-offset-2 hover:underline focus-visible:underline" title={c.company}>{c.company}</Link>, sortValue: (c) => c.company, csv: (c) => c.company }),
    {
      key: "case", header: "Refund for", sortValue: (r) => (isCase(r) ? EMP_REFUND_KIND_LABEL[r.case.kind] : "Hours this month"),
      csv: (r) => (isCase(r) ? `${EMP_REFUND_KIND_LABEL[r.case.kind]}: ${r.case.why}` : r.plan === "upfront" ? "Hours, paid upfront" : `Hours, month ${r.month ?? "-"}`),
      cell: (r) =>
        isCase(r) ? (
          <div className="w-[13rem]">
            <p className="font-medium">{EMP_REFUND_KIND_LABEL[r.case.kind]}</p>
            <p className="text-xs text-text-subtle">{r.case.why}</p>
          </div>
        ) : (
          <span className="whitespace-nowrap text-text-subtle">{r.plan === "upfront" ? "Hours, paid upfront" : "Hours this month"}</span>
        ),
    },
    col("fpoc"),
    col("phone", { cell: (c) => (c.phone ? <a href={`tel:${c.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{c.phone}</a> : NONE), csv: (c) => c.phone ?? "" }),
    col("email", { cell: (c) => (c.email ? <a href={`mailto:${c.email}`} className="block max-w-[13rem] truncate hover:underline" title={c.email}>{c.email}</a> : NONE), csv: (c) => c.email ?? "" }),
    col("offer"),
    col("candidate", { cell: (c) => (c.candidate ? <span className="block max-w-[10rem] truncate" title={c.candidate}>{c.candidate}</span> : NONE), sortValue: (c) => c.candidate, csv: (c) => c.candidate }),
    col("band"),
    col("timesheet"),
    col("paid", { cell: (c) => <div className="flex flex-col items-end">{money(c.paidMinor, c.currency)}<DateCell r={c} today={today} /></div>, sortValue: (c) => c.paidMinor, csv: (c) => (c.paidMinor == null ? "Unknown" : `${c.currency} ${c.paidMinor / 100}`) }),
    col("promo"),
    col("cycle"),
    col("expected"),
    col("fixedoff"),
    col("worked"),
    col("leave"),
    col("balance"),
    {
      ...col("refund", { sortValue: (c) => c.owedMinor, csv: (c) => (c.status === "to_refund" || c.status === "check" ? (c.owedMinor == null ? "Unknown" : `${c.currency} ${c.owedMinor / 100}`) : EMP_REFUND_STATUS_LABEL[c.status]) }),
      cell: (r) => {
        if (!isCase(r)) return byKey.get("refund")!.cell(r);
        const c = r.case;
        const ref = c.refunds.findLast((x) => x.reference)?.reference;
        const due = c.status === "to_refund" || c.status === "check";
        return (
          <div className={cn("flex flex-col items-end gap-1 rounded-md transition-colors duration-700 motion-reduce:transition-none", flash === c.key && "bg-success-soft")}>
            {due ? (c.owedMinor == null ? <p className="text-xs whitespace-nowrap text-text-subtle">Amount unknown</p> : c.owedMinor ? <p className="nums whitespace-nowrap font-medium">{m(Math.max(0, c.owedMinor - c.refundedMinor), c.currency)}</p> : null) : null}
            {due && c.refundedMinor > 0 && c.owedMinor ? <p className="text-xs whitespace-nowrap text-text-subtle nums">{m(c.refundedMinor, c.currency)} of {m(c.owedMinor, c.currency)} back</p> : null}
            {!due || c.status === "check" ? <StatusBadge tone={CASE_TONE[c.status]} label={EMP_REFUND_STATUS_LABEL[c.status]} /> : null}
            {ref && !due ? <ReferenceCell reference={ref} /> : null}
            {canWrite && c.action && due ? (
              <button type="button" onClick={() => { focus.remember(); setSaved(null); setOpenCase(c); }} className={cn(buttonClass({ variant: "primary", size: "sm" }), "whitespace-nowrap")}>
                Record refund
              </button>
            ) : null}
          </div>
        );
      },
    },
  ];

  const pill = (key: Filter, label: string) => (
    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors touch:min-h-11", FOCUS, filter === key ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
      {label} <span className="nums text-text-subtle">{counts[key].toLocaleString("en-IN")}</span>
    </button>
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className={saved ? "text-sm text-text-subtle" : "sr-only"}>{saved}</p>
        {canWrite ? (
          <button type="button" onClick={() => { focus.remember(); setSaved(null); setOpen("manual"); }} className={cn(buttonClass({ variant: "primary" }), "ml-auto whitespace-nowrap")}>
            <Plus aria-hidden className="size-4" />
            Add a manual refund
          </button>
        ) : null}
      </div>
      <SmartTable
        columns={columns}
        rows={list}
        rowKey={keyOf}
        caption="Employer refunds"
        exportName="Employer refunds"
        storageKey="emp-hours-refunds-v6"
        pageSize={10}
        initialSort={[]}
        searchText={(r) =>
          isCase(r)
            ? `${r.case.company} ${r.case.email ?? ""} ${r.case.phone ?? ""} ${(r.case.phone ?? "").replace(/\s+/g, "")} ${r.case.candidate} ${EMP_REFUND_KIND_LABEL[r.case.kind]} ${r.case.orderId ?? ""} ${r.case.extraPaymentId ?? ""} ${r.case.refunds.map((x) => x.reference ?? "").join(" ")}`
            : `${r.company} ${r.fpoc ?? ""} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.candidate} ${r.role} ${r.band ?? ""}`
        }
        searchPlaceholder="Search company, FPOC, candidate, order"
        empty={filter === "all" ? "Nothing to refund." : `No rows: ${HOURS_STATE_LABEL[filter as HoursState].toLowerCase()}.`}
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label="Paid" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
              {([["all", "All"], ["monthly", "Partially paid"], ["upfront", "Fully paid"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={paidBy === k} onClick={() => setPaidBy(k)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors touch:min-h-11", FOCUS, paidBy === k ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
                  {label} <span className="nums text-text-subtle">{planCounts[k].toLocaleString("en-IN")}</span>
                </button>
              ))}
            </div>
            <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
              {pill("all", "All")}
              {STATES.filter((s) => counts[s] > 0 || s === "refund").map((s) => pill(s, HOURS_STATE_LABEL[s]))}
            </div>
          </div>
        }
      />
      {openCase ? <RecordDialog r={openCase} today={today} onClose={close} onSaved={(t) => done(t, openCase.key)} /> : null}
      {open === "manual" ? <ManualDialog rows={rows} onClose={close} onSaved={(t) => done(t, null)} /> : open ? <LogDialog r={open} onClose={close} onSaved={(t) => done(t, open.proposalId)} /> : null}
    </div>
  );
}
