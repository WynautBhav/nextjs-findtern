"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DateInput } from "@/components/admin/date-input";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { ReferenceCell } from "@/components/admin/finance/intern-refunds-table";
import { EMP_REFUND_KIND_LABEL, EMP_REFUND_STATUS_LABEL, REFUND_STATUSES, type EmpRefundStatus, type RefundCase } from "@/lib/admin/finance/employer-refund-cases";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useReturnFocus } from "@/components/ui/return-focus";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const istDay = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const TONE: Record<EmpRefundStatus, StatusTone> = { to_refund: "warning", check: "danger", refunded: "success", credited: "info", not_refundable: "neutral" };
const ORDER: Record<EmpRefundStatus, number> = { to_refund: 0, check: 1, refunded: 2, credited: 3, not_refundable: 4 };
type Filter = "all" | EmpRefundStatus;

/** "12,500.50" → 1250050; null when it is not a plain amount with at most two decimals. */
function toMinor(text: string): number | null {
  const t = text.replace(/[,\s₹$]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
const asText = (minor: number) => (minor / 100).toFixed(minor % 100 ? 2 : 0);

/**
 * The signature detail: on a case still to refund through Razorpay, how much of its 180-day refund window is gone, as a
 * 2px line under the date. Past the last day the money can only go back by bank, and the line says so.
 */
function DateCell({ r, today }: { r: RefundCase; today: string }) {
  if (!r.at) return NONE;
  const open = r.status === "to_refund" && r.gatewayUntil;
  if (!open) return <p className="nums whitespace-nowrap">{formatDate(r.at)}</p>;
  const start = dayMs(istDay(r.at));
  const end = dayMs(r.gatewayUntil!);
  const now = dayMs(today);
  const pct = Math.min(100, Math.max(0, ((now - start) / Math.max(1, end - start)) * 100));
  const left = Math.round((end - now) / 86_400_000);
  return (
    <div className="min-w-[8rem]">
      <p className="nums whitespace-nowrap">{formatDate(r.at)}</p>
      <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${Math.round(pct)}% of the Razorpay refund window has passed`}>
        <span className={cn("block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", left <= 14 ? "bg-warning" : "bg-[color:var(--admin-tile)]")} style={{ width: `${pct}%` }} />
      </div>
      <p className={cn("mt-1 text-xs nums", left < 0 ? "text-danger" : "text-text-subtle")}>{left < 0 ? "Bank refund only" : left === 0 ? "Razorpay: last day" : `Razorpay: ${left} ${left === 1 ? "day" : "days"} left`}</p>
    </div>
  );
}

function RecordDialog({ r, today, onClose, onSaved }: { r: RefundCase; today: string; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [key] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  const cap = r.leftMinor;
  const suggested = r.status === "to_refund" && r.owedMinor != null ? Math.max(0, r.owedMinor - r.refundedMinor) : null;
  const surplus = r.action === "surplus";
  const [amount, setAmount] = useState(suggested != null && suggested > 0 ? asText(cap != null ? Math.min(suggested, cap) : suggested) : "");
  const [reference, setReference] = useState("");
  const [refundedOn, setRefundedOn] = useState(today);
  const [reason, setReason] = useState(r.status === "not_refundable" ? "" : r.why);
  const [creditNote, setCreditNote] = useState(true);
  const [busy, setBusy] = useState<"refund" | "rollover" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const minor = surplus ? (cap ?? 0) : toMinor(amount);
  const amountError = surplus ? null : minor === null || minor <= 0 ? "Enter an amount above zero." : cap != null && minor > cap ? `At most ${m(cap, r.currency)}.` : null;

  async function send(action: "refund" | "rollover") {
    if (action === "refund") {
      if (amountError || minor == null) return setError(amountError);
      if (!reference.trim()) return setError("Enter the bank, UPI or Razorpay reference.");
      if (!surplus && reason.trim().length < 3) return setError("Say why, in a few words.");
    }
    setBusy(action);
    setError(null);
    const url = surplus ? `/api/admin/billing/credits/${encodeURIComponent(r.creditId!)}` : `/api/admin/orders/${encodeURIComponent(r.orderId!)}/refund`;
    const body = surplus
      ? action === "rollover"
        ? { action: "rollover" }
        : { action: "refund", referenceId: reference.trim(), refundedOn, ...(reason.trim() ? { reason: reason.trim() } : {}) }
      : { amountMinor: minor, currency: r.currency, referenceId: reference.trim(), refundedOn, reason: reason.trim(), idempotencyKey: key, ...(r.action === "extra" ? { extraPaymentId: r.extraPaymentId } : { issueCreditNote: creditNote }) };
    const res = await csrfFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(null);
    if (!res) return setError("Couldn't reach the server. Try again.");
    if (!res.ok) return setError(res.status === 403 ? "You need permission to change transactions." : (out?.error ?? "Could not save."));
    onSaved(action === "rollover" ? `${m(cap ?? 0, r.currency)} rolled over for ${r.company}.` : `${m(minor ?? 0, r.currency)} refund to ${r.company} recorded.`);
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record refund</DialogTitle>
          <DialogDescription>{r.company} · {EMP_REFUND_KIND_LABEL[r.kind]}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); void send("refund"); }} className="space-y-4" noValidate>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border border-[color:var(--admin-rule)] px-3 py-2.5 text-sm">
            <dt className="text-xs text-text-subtle">{r.status === "to_refund" ? "Owed back" : "Paid"}</dt>
            <dt className="text-right text-xs text-text-subtle">Can still go back</dt>
            <dd className="nums font-medium">{r.status === "to_refund" && r.owedMinor != null ? m(r.owedMinor, r.currency) : r.paidMinor != null ? m(r.paidMinor, r.currency) : "Unknown"}</dd>
            <dd className="nums text-right font-medium">{cap != null ? m(cap, r.currency) : "Check Razorpay"}</dd>
          </dl>
          {surplus ? null : (
            <div>
              <label htmlFor={`${uid}-amt`} className="mb-1 block text-sm font-medium">Amount ({r.currency === "USD" ? "$" : "₹"})</label>
              <input id={`${uid}-amt`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={Boolean(amount && amountError)} aria-describedby={`${uid}-amt-hint`} className={cn(FIELD, "nums")} disabled={Boolean(busy)} autoFocus />
              <p id={`${uid}-amt-hint`} className={cn("mt-1 text-xs", amount && amountError ? "text-danger" : "text-text-subtle")}>
                {(amount && amountError) || (suggested != null && minor != null && minor < suggested ? `Part refund: ${m(suggested - minor, r.currency)} still owed.` : r.status === "not_refundable" ? "Refund by choice: the terms make it final." : "In the currency it was paid in.")}
              </p>
            </div>
          )}
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Reference</label>
            <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} placeholder="UTR, UPI or Razorpay refund ID" className={cn(FIELD, "font-mono")} disabled={Boolean(busy)} autoFocus={surplus} />
          </div>
          <div>
            <label htmlFor={`${uid}-date`} className="mb-1 block text-sm font-medium">Refund date</label>
            <DateInput id={`${uid}-date`} max={today} value={refundedOn} onChange={(e) => setRefundedOn(e.target.value)} className={FIELD} disabled={Boolean(busy)} />
          </div>
          <div>
            <label htmlFor={`${uid}-why`} className="mb-1 block text-sm font-medium">Reason{surplus ? " (optional)" : ""}</label>
            <input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoComplete="off" className={FIELD} disabled={Boolean(busy)} />
          </div>
          {r.action === "order" ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={creditNote} onChange={(e) => setCreditNote(e.target.checked)} className="size-4 accent-[color:var(--color-primary)]" disabled={Boolean(busy)} />
              Issue the GST credit note
            </label>
          ) : null}
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter className="gap-2">
            <button type="button" onClick={onClose} disabled={Boolean(busy)} className={buttonClass({ variant: "outline" })}>Cancel</button>
            {surplus ? (
              <button type="button" onClick={() => void send("rollover")} disabled={Boolean(busy)} className={buttonClass({ variant: "light" })}>
                {busy === "rollover" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                Roll over instead
              </button>
            ) : null}
            <button type="submit" disabled={Boolean(busy)} className={buttonClass({ variant: "primary" })}>
              {busy === "refund" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Record refund
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Billing › Employers › Refunds: every case where money could go back to a company, its status worked out, and Record refund. */
export function EmployerRefundsTable({ rows, canWrite, today }: { rows: RefundCase[]; canWrite: boolean; today: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<RefundCase | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const focus = useReturnFocus();
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: rows.length, to_refund: 0, check: 0, refunded: 0, credited: 0, not_refundable: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  const columns: SmartColumn<RefundCase>[] = [
    {
      key: "company", header: "Company", fixed: true, sortValue: (r) => r.company, csv: (r) => r.company,
      cell: (r) => (
        <div className="max-w-[14rem] min-w-0">
          <Link href={`/admin/companies/${encodeURIComponent(r.employerId)}?tab=payments`} className="block truncate font-medium underline-offset-2 hover:underline focus-visible:underline">{r.company}</Link>
          {r.email ? <span className="block truncate text-xs text-text-subtle" title={r.email}>{r.email}</span> : null}
          {r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="block text-xs text-text-subtle nums hover:underline">{r.phone}</a> : null}
        </div>
      ),
    },
    { key: "email", header: "Email", defaultHidden: true, csv: (r) => r.email ?? "", cell: (r) => r.email ?? NONE },
    { key: "phone", header: "Phone", defaultHidden: true, csv: (r) => r.phone ?? "", cell: (r) => r.phone ?? NONE },
    { key: "candidate", header: "Candidate", sortValue: (r) => r.candidate, csv: (r) => r.candidate, cell: (r) => (r.candidate ? <span className="block max-w-[12rem] truncate" title={r.candidate}>{r.candidate}</span> : NONE) },
    {
      key: "case", header: "Case", sortValue: (r) => EMP_REFUND_KIND_LABEL[r.kind], csv: (r) => `${EMP_REFUND_KIND_LABEL[r.kind]}: ${r.why}`,
      cell: (r) => (
        <div className="w-[15rem]">
          <p className="font-medium">{EMP_REFUND_KIND_LABEL[r.kind]}</p>
          <p className="text-xs text-text-subtle">{r.why}</p>
        </div>
      ),
    },
    { key: "paid", header: "Paid", numeric: true, sortValue: (r) => r.paidMinor, csv: (r) => (r.paidMinor == null ? "Unknown" : `${r.currency} ${r.paidMinor / 100}`), cell: (r) => (r.paidMinor == null ? <span className="text-text-subtle">Unknown</span> : <span className="nums whitespace-nowrap">{m(r.paidMinor, r.currency)}</span>) },
    {
      key: "owed", header: "Owed back", numeric: true, sortValue: (r) => r.owedMinor, csv: (r) => (r.owedMinor == null ? "Unknown" : r.owedMinor ? `${r.currency} ${r.owedMinor / 100}` : ""),
      cell: (r) => (r.owedMinor == null ? <span className="text-text-subtle">Unknown</span> : r.owedMinor ? <span className="nums whitespace-nowrap font-medium">{m(r.owedMinor, r.currency)}</span> : NONE),
    },
    {
      key: "refunded", header: "Refunded", numeric: true, sortValue: (r) => r.refundedMinor, csv: (r) => (r.refundedMinor ? `${r.currency} ${r.refundedMinor / 100}` : ""),
      cell: (r) =>
        r.refundedMinor ? (
          <div className="whitespace-nowrap">
            <p className="nums">{m(r.refundedMinor, r.currency)}</p>
            {r.refunds.length > 1 ? <p className="text-xs text-text-subtle nums">{r.refunds.length} refunds</p> : null}
          </div>
        ) : NONE,
    },
    {
      key: "status", header: "Status", sortValue: (r) => ORDER[r.status], csv: (r) => EMP_REFUND_STATUS_LABEL[r.status],
      cell: (r) => (
        <div className={cn("rounded-md transition-colors duration-700 motion-reduce:transition-none", flash === r.key && "bg-success-soft")}>
          <StatusBadge tone={TONE[r.status]} label={EMP_REFUND_STATUS_LABEL[r.status]} />
          {r.status === "to_refund" && r.refundedMinor > 0 && r.owedMinor ? <p className="mt-1 text-xs text-text-subtle nums">{m(r.refundedMinor, r.currency)} of {m(r.owedMinor, r.currency)}</p> : null}
        </div>
      ),
    },
    { key: "date", header: "Date", sortValue: (r) => r.at, csv: (r) => (r.at ? istDay(r.at) : ""), cell: (r) => <DateCell r={r} today={today} /> },
    { key: "until", header: "Razorpay until", defaultHidden: true, sortValue: (r) => r.gatewayUntil, csv: (r) => r.gatewayUntil ?? "", cell: (r) => (r.gatewayUntil ? <span className="nums whitespace-nowrap">{formatDate(`${r.gatewayUntil}T06:00:00Z`)}</span> : NONE) },
    { key: "order", header: "Order", defaultHidden: true, csv: (r) => r.extraPaymentId ?? r.orderId ?? "", cell: (r) => (r.orderId ? <code className="font-mono text-[13px]">{r.extraPaymentId ?? r.orderId}</code> : NONE) },
    {
      key: "action", header: "Reference", fixed: true, csv: (r) => r.refunds.map((x) => x.reference).filter(Boolean).join("; "),
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => {
        const ref = r.refunds.findLast((x) => x.reference)?.reference;
        const button = canWrite && r.action ? (
          <button type="button" onClick={() => { focus.remember(); setSaved(null); setOpen(r); }} className={cn(buttonClass({ variant: r.status === "to_refund" || r.status === "check" ? "primary" : "outline", size: "sm" }), "whitespace-nowrap")}>
            Record refund
          </button>
        ) : null;
        if (r.status === "refunded" || (r.status === "to_refund" && ref)) {
          return (
            <div className="space-y-1">
              {ref ? <ReferenceCell reference={ref} /> : <span className="text-xs text-text-subtle">No reference</span>}
              {r.status === "to_refund" ? button : null}
            </div>
          );
        }
        return button ?? NONE;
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
      <p role="status" className={saved ? "text-sm text-text-subtle" : "sr-only"}>{saved}</p>
      <SmartTable
        columns={columns}
        rows={list}
        rowKey={(r) => r.key}
        caption="Employer refunds"
        exportName="Employer refunds"
        storageKey="emp-refunds-v1"
        pageSize={10}
        initialSort={[{ key: "status", dir: "asc" }, { key: "date", dir: "desc" }]}
        searchText={(r) => `${r.company} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.candidate} ${r.orderId ?? ""} ${r.extraPaymentId ?? ""} ${r.refunds.map((x) => x.reference ?? "").join(" ")}`}
        searchPlaceholder="Search company, candidate, order, reference"
        empty={filter === "all" ? "No employer has paid yet." : `No ${EMP_REFUND_STATUS_LABEL[filter as EmpRefundStatus].toLowerCase()} cases.`}
        toolbar={
          <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {pill("all", "All")}
            {REFUND_STATUSES.map((s) => pill(s, EMP_REFUND_STATUS_LABEL[s]))}
          </div>
        }
      />
      {open ? (
        <RecordDialog
          r={open}
          today={today}
          onClose={() => { setOpen(null); focus.restore(); }}
          onSaved={(text) => {
            const k = open.key;
            setOpen(null);
            focus.restore();
            setSaved(text);
            setFlash(k);
            window.setTimeout(() => setFlash((f) => (f === k ? null : f)), 1400);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
