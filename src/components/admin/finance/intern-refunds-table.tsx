"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonLine } from "@/components/admin/person-line";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { REFERENCE_MAX, REFUND_STATUS_LABEL, type RefundRow, type RefundStatus } from "@/lib/admin/finance/intern-refunds";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const NAME_LINK = "font-medium underline-offset-2 hover:underline focus-visible:underline";
const IST = "Asia/Kolkata";
const istDay = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: IST });
const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: IST });
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

const TONE: Record<RefundStatus, StatusTone> = { eligible: "warning", not_eligible: "neutral", refunded: "success" };
const ORDER: Record<RefundStatus, number> = { eligible: 0, refunded: 1, not_eligible: 2 };
/** 3 misses end the guarantee (FREE_DECLINES = 2, owner 3 Dec 2026). */
const MISS_LIMIT = 3;

type Filter = "all" | RefundStatus;

/** The signature detail: how far through the 6-month window the candidate is, as a 2px line under the refund date. */
function RefundDateCell({ r, today }: { r: RefundRow; today: string }) {
  if (!r.refundDate || !r.startsAt) return NONE;
  const start = dayMs(istDay(r.startsAt));
  const end = dayMs(r.refundDate);
  const now = dayMs(today);
  const pct = Math.min(100, Math.max(0, ((now - start) / Math.max(1, end - start)) * 100));
  const left = Math.round((end - now) / 86_400_000);
  const note = r.status !== "eligible" ? null : left > 0 ? `${left} ${left === 1 ? "day" : "days"} left` : left === 0 ? "Today" : `${-left} ${left === -1 ? "day" : "days"} ago`;
  return (
    <div className="min-w-[7.5rem]">
      <p className="nums whitespace-nowrap">{formatDate(`${r.refundDate}T06:00:00Z`)}</p>
      {r.status === "eligible" ? (
        <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${Math.round(pct)}% of the guarantee window has passed`}>
          <span className={cn("block h-full rounded-full", left <= 0 ? "bg-warning" : "bg-[color:var(--admin-tile)]")} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {note ? <p className="mt-1 text-xs text-text-subtle nums">{note}</p> : null}
    </div>
  );
}

export function ReferenceCell({ reference }: { reference: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked (insecure origin or permission): the ID stays selectable on screen.
    }
  };
  return (
    <span className="inline-flex max-w-[12rem] items-center gap-1">
      <code className="truncate font-mono text-[13px] select-all" title={reference}>{reference}</code>
      <button type="button" onClick={copy} className={cn("grid size-7 shrink-0 place-items-center rounded-md text-text-subtle transition-colors hover:bg-[color:var(--admin-panel-2)] hover:text-foreground touch:size-11", FOCUS)}>
        {copied ? <Check aria-hidden className="size-3.5 text-success" /> : <Copy aria-hidden className="size-3.5" />}
        <span className="sr-only">{copied ? "Copied" : `Copy reference ${reference}`}</span>
      </button>
      <span aria-live="polite" className="sr-only">{copied ? "Reference copied" : ""}</span>
    </span>
  );
}

/** ₹ text the admin typed → paise; null when it is not a plain amount with at most 2 decimals. */
function toMinor(text: string): number | null {
  const t = text.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

function LogPaymentDialog({ r, today, onClose, onSaved }: { r: RefundRow; today: string; onClose: () => void; onSaved: (reference: string, amountMinor: number) => void }) {
  const uid = useId();
  const paid = r.payment?.amountMinor ?? r.paidMinor;
  const [amount, setAmount] = useState((paid / 100).toFixed(paid % 100 ? 2 : 0));
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = toMinor(amount);
  const amountError = minor === null || minor <= 0 ? "Enter an amount above ₹0." : minor > paid ? `At most ${inr(paid)}, what the candidate paid.` : null;
  const early = r.refundDate && today < r.refundDate;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ref = reference.trim();
    if (amountError || minor === null) return setError(amountError);
    if (ref.length < 4) return setError("Enter the bank, UPI or gateway reference ID.");
    setBusy(true);
    setError(null);
    const res = await csrfFetch("/api/admin/finance/intern/refunds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ internId: r.internId, amountMinor: minor, reference: ref }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { reference?: string; error?: string } | null;
    setBusy(false);
    if (!res?.ok || !out?.reference) return setError(out?.error ?? "Could not save. Check your connection and try again.");
    onSaved(out.reference, minor);
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log refund payment</DialogTitle>
          <DialogDescription>Record a refund already sent by bank or UPI.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 rounded-md border border-[color:var(--admin-rule)] px-3 py-2.5 text-sm">
            <dt className="sr-only">Candidate</dt>
            <dd className="min-w-0"><PersonLine name={r.name} email={r.email} phone={r.phone} /></dd>
            <dt className="sr-only">Paid</dt>
            <dd className="text-right">
              <span className="block text-xs text-text-subtle">Paid</span>
              <span className="nums font-medium">{inr(paid)}</span>
            </dd>
          </dl>
          <div>
            <label htmlFor={`${uid}-amt`} className="mb-1 block text-sm font-medium">Refund amount (₹)</label>
            <input id={`${uid}-amt`} inputMode="decimal" autoComplete="off" value={amount} onChange={(x) => setAmount(x.target.value)} aria-invalid={Boolean(amountError)} aria-describedby={`${uid}-amt-hint`} className={cn(FIELD, "nums")} disabled={busy} />
            <p id={`${uid}-amt-hint`} className={cn("mt-1 text-xs", amountError ? "text-danger" : "text-text-subtle")}>
              {amountError ?? (minor !== null && minor < paid ? `Partial refund: ${inr(paid - minor)} kept.` : "Full refund.")}
            </p>
          </div>
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Payment reference ID</label>
            <input id={`${uid}-ref`} value={reference} onChange={(x) => setReference(x.target.value)} maxLength={REFERENCE_MAX} autoComplete="off" spellCheck={false} placeholder="UTR, UPI or gateway ID" required className={cn(FIELD, "font-mono")} disabled={busy} autoFocus />
          </div>
          {early ? <p className="text-xs text-text-subtle">Early refund: the refund date is {formatDate(`${r.refundDate}T06:00:00Z`)}.</p> : null}
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter>
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline" })}>Cancel</button>
            <button type="submit" disabled={busy} className={buttonClass({ variant: "primary" })}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Approve
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RefundsTable({ rows: initial, canWrite, today }: { rows: RefundRow[]; canWrite: boolean; today: string }) {
  const router = useRouter();
  const [logged, setLogged] = useState<Record<string, { reference: string; amountMinor: number }>>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [logging, setLogging] = useState<RefundRow | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [saved, setSaved] = useState<string | null>(null);

  // A refund logged here shows at once; the server copy replaces it on refresh.
  const rows = useMemo(
    () => initial.map((r) => (logged[r.internId] && r.status !== "refunded" ? { ...r, status: "refunded" as const, canLog: false, refunded: { amountMinor: logged[r.internId].amountMinor, reference: logged[r.internId].reference, at: new Date().toISOString() } } : r)),
    [initial, logged],
  );
  const counts = useMemo(() => {
    const c = { all: rows.length, eligible: 0, not_eligible: 0, refunded: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  const columns: SmartColumn<RefundRow>[] = [
    {
      key: "name", header: "Name", fixed: true, sortValue: (r) => r.name, csv: (r) => r.name,
      cell: (r) => <Link href={`/admin/interns/${encodeURIComponent(r.internId)}`} className={cn(NAME_LINK, "block max-w-[12rem] truncate")}>{r.name}</Link>,
    },
    { key: "email", header: "Email", sortValue: (r) => r.email, csv: (r) => r.email ?? "", cell: (r) => (r.email ? <span className="block max-w-[14rem] truncate text-text-subtle" title={r.email}>{r.email}</span> : NONE) },
    { key: "phone", header: "Phone number", sortValue: (r) => r.phone, csv: (r) => r.phone ?? "", cell: (r) => (r.phone ? <a href={`tel:${r.phone.replace(/\s+/g, "")}`} className="nums whitespace-nowrap hover:underline">{r.phone}</a> : NONE) },
    { key: "promo", header: "Promo applied", sortValue: (r) => r.promo, csv: (r) => r.promo ?? "None", cell: (r) => (r.promo ? <code className="font-mono text-[13px]">{r.promo}</code> : NONE) },
    {
      key: "type", header: "Account type", sortValue: (r) => (r.college ? "College" : "Individual"), csv: (r) => (r.college ? "College" : "Individual"),
      cell: (r) => <StatusBadge tone={r.college ? "info" : "neutral"} label={r.college ? "College" : "Individual"} dot={false} />,
    },
    {
      key: "paid", header: "Amount paid", numeric: true, sortValue: (r) => (r.college ? null : r.paidMinor), csv: (r) => (r.college ? "Not applicable" : r.paidMinor / 100),
      cell: (r) => (r.college ? <span className="text-text-subtle">Not applicable</span> : inr(r.paidMinor)),
    },
    {
      key: "starts", header: "Guarantee starts", sortValue: (r) => r.startsAt, csv: (r) => (r.startsAt ? `${istDay(r.startsAt)} ${istTime(r.startsAt)}` : ""),
      cell: (r) => (r.startsAt ? <div className="whitespace-nowrap"><p className="nums">{formatDate(r.startsAt)}</p><p className="text-xs text-text-subtle nums">{istTime(r.startsAt)} IST</p></div> : NONE),
    },
    { key: "refundDate", header: "Refund date", sortValue: (r) => r.refundDate, csv: (r) => r.refundDate ?? "", cell: (r) => <RefundDateCell r={r} today={today} /> },
    {
      key: "declined", header: "Proposals declined", numeric: true, sortValue: (r) => r.misses, csv: (r) => `${r.misses} / ${r.received}`,
      cell: (r) => (
        <span className={cn("nums whitespace-nowrap", r.misses >= MISS_LIMIT && "font-medium text-danger")} title="Declined or left to lapse / internship offers received">
          {r.misses} <span className={r.misses >= MISS_LIMIT ? undefined : "text-text-subtle"}>/ {r.received}</span>
        </span>
      ),
    },
    {
      key: "hidden", header: "Open to work", numeric: true, sortValue: (r) => r.hiddenDays, csv: (r) => `${r.hiddenDays} days hidden`,
      cell: (r) => <span className={cn("nums whitespace-nowrap", r.hiddenOver ? "font-medium text-danger" : r.hiddenDays === 0 && "text-text-subtle")}>{r.hiddenDays} {r.hiddenDays === 1 ? "day" : "days"} hidden</span>,
    },
    {
      key: "status", header: "Status", sortValue: (r) => ORDER[r.status], csv: (r) => (r.reason ? `${REFUND_STATUS_LABEL[r.status]}: ${r.reason}` : REFUND_STATUS_LABEL[r.status]),
      cell: (r) => (
        <div className={cn("min-w-[7rem] rounded-md transition-colors duration-700 motion-reduce:transition-none", flash === r.internId && "bg-success-soft")}>
          <StatusBadge tone={TONE[r.status]} label={REFUND_STATUS_LABEL[r.status]} />
          {r.reason ? <p className="mt-1 max-w-[11rem] text-xs text-text-subtle">{r.reason}</p> : null}
          {r.status === "refunded" && r.refunded && r.refunded.amountMinor < r.paidMinor ? <p className="mt-1 text-xs text-text-subtle nums">{inr(r.refunded.amountMinor)} of {inr(r.paidMinor)}</p> : null}
        </div>
      ),
    },
    {
      key: "reference", header: "Reference", fixed: true, csv: (r) => r.refunded?.reference ?? "",
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => {
        if (r.status === "refunded") return r.refunded?.reference ? <ReferenceCell reference={r.refunded.reference} /> : <span className="text-xs text-text-subtle">No reference</span>;
        if (!canWrite) return NONE;
        return (
          <div>
            <button
              type="button"
              disabled={!r.canLog}
              title={r.status === "not_eligible" ? (r.reason ?? "Not eligible") : (r.blocked ?? undefined)}
              onClick={() => { setSaved(null); setLogging(r); }}
              className={cn(buttonClass({ variant: "outline", size: "sm" }), "whitespace-nowrap")}
            >
              Log payment
            </button>
            {r.status === "eligible" && r.blocked ? <p className="mt-1 text-xs text-text-subtle">{r.blocked}</p> : null}
          </div>
        );
      },
    },
  ];

  const pill = (key: Filter, label: string) => (
    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors", FOCUS, filter === key ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
      {label} <span className="nums text-text-subtle">{counts[key].toLocaleString("en-IN")}</span>
    </button>
  );

  return (
    <div className="space-y-2">
      <p role="status" className={saved ? "text-sm text-text-subtle" : "sr-only"}>{saved}</p>
      <SmartTable
        columns={columns}
        rows={list}
        rowKey={(r) => r.internId}
        caption="Candidate refunds"
        exportName="Refunds"
        storageKey="intern-refunds-v2"
        initialSort={[{ key: "status", dir: "asc" }, { key: "refundDate", dir: "asc" }]}
        searchText={(r) => `${r.name} ${r.email ?? ""} ${r.phone ?? ""} ${(r.phone ?? "").replace(/\s+/g, "")} ${r.refunded?.reference ?? ""}`}
        searchPlaceholder="Search name, email, phone, reference"
        empty={filter === "all" ? "No candidate has a live AI interview score yet." : `No ${REFUND_STATUS_LABEL[filter as RefundStatus].toLowerCase()} candidates.`}
        toolbar={
          <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {pill("all", "All")}
            {pill("eligible", "Eligible")}
            {pill("not_eligible", "Not eligible")}
            {pill("refunded", "Refunded")}
          </div>
        }
      />
      <p className="text-xs text-text-subtle">Hidden days add up from 3 Dec 2026; hidden stretches that ended before then were not recorded.</p>
      {logging ? (
        <LogPaymentDialog
          r={logging}
          today={today}
          onClose={() => setLogging(null)}
          onSaved={(reference, amountMinor) => {
            const who = logging;
            setLogging(null);
            setLogged((m) => ({ ...m, [who.internId]: { reference, amountMinor } }));
            setFlash(who.internId);
            window.setTimeout(() => setFlash((f) => (f === who.internId ? null : f)), 1400);
            setSaved(`${inr(amountMinor)} refund to ${who.name} logged.`);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
