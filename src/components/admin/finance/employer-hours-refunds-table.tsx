"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { useReturnFocus } from "@/components/ui/return-focus";
import { hoursRefund, type HoursRefundRow, type HoursState } from "@/lib/admin/finance/employer-hours-refund";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const h = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;
const day = (iso: string) => formatDate(`${iso}T06:00:00Z`);

export const HOURS_STATE_LABEL: Record<HoursState, string> = { refund: "To refund", waiting: "Timesheet pending", none: "No refund required", not_paid: "Month not paid", refunded: "Refunded", not_started: "Not started" };
const TONE: Record<HoursState, StatusTone> = { refund: "warning", waiting: "info", none: "neutral", not_paid: "neutral", refunded: "success", not_started: "neutral" };
const STATES: HoursState[] = ["refund", "waiting", "none", "not_paid", "refunded", "not_started"];
type Filter = "all" | HoursState;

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
          <dd className="nums text-right font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function AmountField({ id, currency, value, onChange, cap, disabled, autoFocus }: { id: string; currency: string; value: string; onChange: (v: string) => void; cap: number; disabled: boolean; autoFocus?: boolean }) {
  const minor = toMinor(value);
  const err = value && (minor == null ? "Enter a plain amount." : minor > cap ? `At most ${m(cap, currency)}, what this month was charged.` : null);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">Amount ({currency === "USD" ? "$" : "₹"})</label>
      <input id={id} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(err)} aria-describedby={`${id}-hint`} className={cn(FIELD, "nums")} disabled={disabled} autoFocus={autoFocus} />
      <p id={`${id}-hint`} className={cn("mt-1 text-xs", err ? "text-danger" : "text-text-subtle")}>{err || "Pre-filled from the hours. Change it if you agreed otherwise."}</p>
    </div>
  );
}

/** Sketch 1: Log refund. Employer, offer and candidate as read, the amount pre-filled, the payment reference, Refunded. */
function LogDialog({ r, onClose, onSaved }: { r: HoursRefundRow; onClose: () => void; onSaved: (t: string) => void }) {
  const uid = useId();
  const [amount, setAmount] = useState(asText(r.refundMinor));
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    const minor = toMinor(amount);
    if (minor == null || minor <= 0) return setError("Enter an amount above zero.");
    if (minor > (r.paidMinor ?? 0)) return setError(`At most ${m(r.paidMinor ?? 0, r.currency)}.`);
    if (!reference.trim()) return setError("Enter the payment reference ID.");
    setBusy(true);
    setError(null);
    const e = await post({ proposalId: r.proposalId, month: r.month!, amountMinor: minor, referenceId: reference.trim(), endContract: false, reason: "" });
    setBusy(false);
    if (e) return setError(e);
    onSaved(`${m(minor, r.currency)} refund to ${r.company} recorded.`);
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log refund</DialogTitle>
          <DialogDescription>Month {r.month} · {h(r.balanceHours)} not worked</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-4" noValidate>
          <Facts items={[["Employer name", r.company], ["Refund against offer", r.role], ["Candidate name", r.candidate]]} />
          <AmountField id={`${uid}-amt`} currency={r.currency} value={amount} onChange={setAmount} cap={r.paidMinor ?? 0} disabled={busy} autoFocus />
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Payment reference ID</label>
            <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} placeholder="UTR, UPI or Razorpay refund ID" className={cn(FIELD, "font-mono")} disabled={busy} />
          </div>
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter className="gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline" })}>Cancel</button>
            <button type="submit" disabled={busy} className={buttonClass({ variant: "primary" })}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Refunded
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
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
  const [mode, setMode] = useState<"refund" | "end">("refund");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paid = r?.paidMinor ?? null;
  const done = r?.state === "refunded";
  // Refund only waits for the month's timesheets; ending the contract can settle the month now.
  const pending = r?.state === "waiting";
  const canRefund = paid != null && !done;
  const shown = amount ?? (r && canRefund ? asText(hoursRefund({ expectedHours: r.expectedHours, workedHours: r.workedHours, paidLeaveHours: r.paidLeaveHours, paidMinor: paid }).refundMinor) : "");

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
                  ["Paid last month", paid != null ? m(paid, r.currency) : "Not paid"],
                  ["Expected working hours", h(r.expectedHours)],
                  ["Hours worked", `${h(r.workedHours)}${r.timesheet === "Approved" ? "" : ` (${r.timesheet.toLowerCase()})`}`],
                  ...(r.paidLeaveHours > 0 ? ([["Paid leave", h(r.paidLeaveHours)]] as [string, string][]) : []),
                  ["Refund", r.rateMinor > 0 ? `${h(Math.max(0, r.balanceHours))} × ${m(r.rateMinor, r.currency)}` : "—"],
                ]}
              />
              {pending ? <p className="text-sm text-text-subtle">Timesheets not all approved yet: refund after approval, or end the contract now.</p> : null}
              {canRefund ? <AmountField id={`${uid}-amt`} currency={r.currency} value={shown} onChange={setAmount} cap={paid!} disabled={busy} /> : <p className="text-sm text-text-subtle">{done ? "This month was already refunded." : "This month is not paid: you can only end the contract."}</p>}
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">What to do</legend>
                <div role="radiogroup" className="grid grid-cols-2 gap-2">
                  {(["refund", "end"] as const).map((k) => (
                    <label key={k} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring", mode === k ? "border-foreground bg-[color:var(--admin-panel-2)] font-medium" : "border-[color:var(--admin-rule)] text-text-subtle hover:text-foreground")}>
                      <input type="radio" name={`${uid}-mode`} value={k} checked={mode === k} onChange={() => setMode(k)} className="size-4 accent-[color:var(--color-primary)]" disabled={busy} />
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
export function EmployerHoursRefundsTable({ rows, canWrite }: { rows: HoursRefundRow[]; canWrite: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<HoursRefundRow | "manual" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const focus = useReturnFocus();
  const counts = useMemo(() => {
    const c = { all: rows.length } as Record<Filter, number>;
    for (const s of STATES) c[s] = 0;
    for (const r of rows) c[r.state] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.state === filter);
  const close = () => { setOpen(null); focus.restore(); };
  const done = (text: string, key: string | null) => {
    close();
    setSaved(text);
    if (key) {
      setFlash(key);
      window.setTimeout(() => setFlash((f) => (f === key ? null : f)), 1400);
    }
    router.refresh();
  };

  const columns: SmartColumn<HoursRefundRow>[] = [
    {
      key: "company", header: "Company name", fixed: true, sortValue: (r) => r.company, csv: (r) => r.company,
      cell: (r) => <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className="block max-w-[12rem] truncate font-medium underline-offset-2 hover:underline focus-visible:underline" title={r.company}>{r.company}</Link>,
    },
    { key: "fpoc", header: "FPOC name", sortValue: (r) => r.fpoc, csv: (r) => r.fpoc ?? "", cell: (r) => (r.fpoc ? <span className="block max-w-[10rem] truncate" title={r.fpoc}>{r.fpoc}</span> : NONE) },
    { key: "phone", header: "Phone", csv: (r) => r.phone ?? "", cell: (r) => (r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{r.phone}</a> : NONE) },
    { key: "email", header: "Email", csv: (r) => r.email ?? "", cell: (r) => (r.email ? <a href={`mailto:${r.email}`} className="block max-w-[13rem] truncate hover:underline" title={r.email}>{r.email}</a> : NONE) },
    {
      key: "offer", header: "Offer", sortValue: (r) => r.candidate, csv: (r) => `${r.role}: ${r.candidate}${r.band ? ` (${r.band})` : ""}`,
      cell: (r) => (
        <div className="max-w-[13rem] min-w-0">
          <p className="truncate font-medium" title={r.role}>{r.role}</p>
          <p className="truncate text-xs" title={r.candidate}>{r.candidate}</p>
          <p className="text-xs text-text-subtle">{r.band ?? "No band"}</p>
        </div>
      ),
    },
    {
      key: "timesheet", header: "Timesheet", sortValue: (r) => r.timesheet, csv: (r) => `${r.timesheet}${r.period ? ` ${r.period.start} to ${r.period.end}` : ""}`,
      cell: (r) => (
        <div className="whitespace-nowrap">
          <p>{r.timesheet}</p>
          {r.period ? <p className="text-xs text-text-subtle nums">Month {r.month} · {day(r.period.start)} to {day(r.period.end)}</p> : null}
        </div>
      ),
    },
    { key: "paid", header: "Paid for the last month", numeric: true, sortValue: (r) => r.paidMinor, csv: (r) => (r.paidMinor == null ? "Not paid" : `${r.currency} ${r.paidMinor / 100}`), cell: (r) => (r.paidMinor == null ? <span className="text-text-subtle">Not paid</span> : <span className="nums whitespace-nowrap">{m(r.paidMinor, r.currency)}</span>) },
    { key: "expected", header: "Expected working hours", numeric: true, sortValue: (r) => r.expectedHours, csv: (r) => String(r.expectedHours), cell: (r) => <span className="nums">{h(r.expectedHours)}</span> },
    { key: "worked", header: "No. of hours worked", numeric: true, sortValue: (r) => r.workedHours, csv: (r) => String(r.workedHours), cell: (r) => <span className="nums">{h(r.workedHours)}</span> },
    {
      key: "leave", header: "Paid leave balance", numeric: true, sortValue: (r) => r.paidLeaveHours, csv: (r) => `${r.paidLeaveHours} h used, ${r.paidLeaveLeftDays} of ${r.paidLeaveDays} days left`,
      cell: (r) => (
        <div className="whitespace-nowrap">
          <p className="nums">{h(r.paidLeaveHours)}</p>
          <p className="text-xs text-text-subtle nums">{r.paidLeaveDays ? `${r.paidLeaveLeftDays} of ${r.paidLeaveDays} ${r.paidLeaveDays === 1 ? "day" : "days"} left` : "None allowed"}</p>
        </div>
      ),
    },
    {
      key: "balance", header: "Balance", numeric: true, sortValue: (r) => r.balanceHours, csv: (r) => (r.balanceHours > 0 ? String(r.balanceHours) : "No refund required"),
      cell: (r) => (
        <div className="flex flex-col items-end whitespace-nowrap">
          {r.month == null ? NONE : r.balanceHours > 0 ? <p className="nums font-medium">{h(r.balanceHours)}</p> : <p className="text-text-subtle">No refund required</p>}
          {r.month != null ? <HoursLine r={r} /> : null}
        </div>
      ),
    },
    {
      key: "refund", header: "Refund", numeric: true, fixed: true, sortValue: (r) => r.refundMinor, csv: (r) => (r.refundMinor ? `${r.currency} ${r.refundMinor / 100}` : HOURS_STATE_LABEL[r.state]),
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => (
        <div className={cn("flex flex-col items-end gap-1 rounded-md transition-colors duration-700 motion-reduce:transition-none", flash === r.proposalId && "bg-success-soft")}>
          {r.state === "refund" ? (
            <>
              <p className="nums whitespace-nowrap font-medium">{m(r.refundMinor, r.currency)}</p>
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
        rowKey={(r) => r.proposalId}
        caption="Employer refunds for hours not worked"
        exportName="Employer refunds"
        storageKey="emp-hours-refunds-v1"
        pageSize={10}
        initialSort={[]}
        searchText={(r) => `${r.company} ${r.fpoc ?? ""} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.candidate} ${r.role}`}
        searchPlaceholder="Search company, FPOC, candidate"
        empty={filter === "all" ? "No running internships." : `No rows: ${HOURS_STATE_LABEL[filter as HoursState].toLowerCase()}.`}
        toolbar={
          <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {pill("all", "All")}
            {STATES.filter((s) => counts[s] > 0 || s === "refund").map((s) => pill(s, HOURS_STATE_LABEL[s]))}
          </div>
        }
      />
      {open === "manual" ? <ManualDialog rows={rows} onClose={close} onSaved={(t) => done(t, null)} /> : open ? <LogDialog r={open} onClose={close} onSaved={(t) => done(t, open.proposalId)} /> : null}
    </div>
  );
}
