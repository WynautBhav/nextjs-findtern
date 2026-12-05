"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Eye, Loader2 } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NEW_TAB_ATTRS, NEW_TAB_HINT } from "@/components/ui/new-tab";
import { useReturnFocus } from "@/components/ui/return-focus";
import {
  bonusCounts,
  filterBonusRows,
  filterCollegeInvoices,
  filterWithdrawals,
  invoiceStatusCounts,
  NO_BONUS_FILTER,
  NO_INVOICE_FILTER,
  NO_WITHDRAWAL_FILTER,
  withdrawalCounts,
  type BonusCandidate,
  type BonusCollegeRow,
  type BonusFilter,
  type InvoiceFilter,
  type InvoiceRow,
  type WithdrawalFilter,
  type WithdrawalRow,
} from "@/lib/admin/finance/college-billing";
import { BAND_LABEL as BAND_NAME } from "@/lib/admin/finance/intern-tree";
import { BAND_LABEL as BAND_RANGE } from "@/lib/college/balance";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const NONE = <span className="text-text-subtle">—</span>;
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const DATE = "h-9 rounded-md border border-ink-300 bg-transparent px-2 text-sm nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
const SELECT = "h-9 max-w-[14rem] rounded-md border border-ink-300 bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 touch:h-11";
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const ICON_BTN = cn("inline-flex size-9 items-center justify-center rounded-md text-foreground transition-colors hover:bg-[color:var(--admin-panel-2)] motion-reduce:transition-none touch:size-11", "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring");
const LINK = cn("rounded-sm font-medium underline-offset-4 hover:underline", FOCUS);
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const n = (v: number) => v.toLocaleString("en-IN");
const day = (iso: string | null) => (iso ? formatDate(iso) : null);

type College = { id: string; name: string };

/** One group of filter pills; each count is the length of the list it opens. */
function Pills<K extends string>({ label, value, options, counts, onPick }: { label: string; value: K; options: readonly (readonly [K, string])[]; counts: Record<K, number>; onPick: (k: K) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
      {options.map(([k, text]) => (
        <button key={k || "all"} type="button" aria-pressed={value === k} onClick={() => onPick(k)} className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors motion-reduce:transition-none touch:min-h-11", FOCUS, value === k ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}>
          {text}
          <span className="nums ml-1.5 text-xs text-text-subtle">{n(counts[k] ?? 0)}</span>
        </button>
      ))}
    </div>
  );
}

function CollegePick({ colleges, value, onPick }: { colleges: College[]; value: string; onPick: (id: string) => void }) {
  const id = useId();
  return (
    <label htmlFor={id} className="inline-flex items-center gap-1.5 text-sm">
      <span className="text-text-subtle">College</span>
      <select id={id} value={value} onChange={(e) => onPick(e.target.value)} className={SELECT}>
        <option value="">All colleges</option>
        {colleges.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
    </label>
  );
}

const collegeLink = (id: string, name: string) => (
  <Link href={`/admin/colleges/${encodeURIComponent(id)}`} className={cn(LINK, "block max-w-[10rem] truncate")} title={name}>{name}</Link>
);

/* ── Tab 1: Invoices ─────────────────────────────────────────────── */

export function CollegeInvoicesTable({ rows, colleges }: { rows: InvoiceRow[]; colleges: College[] }) {
  const [f, setF] = useState<InvoiceFilter>(NO_INVOICE_FILTER);
  const shown = useMemo(() => filterCollegeInvoices(rows, f), [rows, f]);
  const counts = useMemo(() => invoiceStatusCounts(rows, f), [rows, f]);
  const pick = <K extends keyof InvoiceFilter>(k: K, v: InvoiceFilter[K]) => setF((p) => ({ ...p, [k]: v }));

  const columns: SmartColumn<InvoiceRow>[] = [
    {
      key: "college", header: "College", fixed: true, sortValue: (r) => r.collegeName, csv: (r) => r.collegeName,
      cell: (r) => (
        <div className="min-w-0">
          {collegeLink(r.collegeId, r.collegeName)}
          <span className="block truncate font-mono text-xs text-text-subtle">{r.collegeCode?.replace(/^College code:\s*/, "") ?? "No code"}</span>
        </div>
      ),
    },
    { key: "code", header: "College code", defaultHidden: true, csv: (r) => r.collegeCode?.replace(/^College code:\s*/, "") ?? "", cell: (r) => (r.collegeCode ? <span className="font-mono text-sm">{r.collegeCode.replace(/^College code:\s*/, "")}</span> : NONE) },
    { key: "seats", header: "Seats bought", numeric: true, sortValue: (r) => r.seatsPurchased, csv: (r) => r.seatsPurchased, cell: (r) => <span className="nums">{n(r.seatsPurchased)}</span> },
    {
      key: "used", header: "Used", numeric: true, sortValue: (r) => r.seatsUsed, csv: (r) => r.seatsUsed,
      cell: (r) => (
        <div className="flex flex-col items-end">
          <span className="nums">{n(r.seatsUsed)}</span>
          {r.seatsPurchased > 0 ? (
            <span className="mt-1 h-1 w-12 overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${r.seatsUsed} of ${r.seatsPurchased} seats used`}>
              <span className="block h-full rounded-full bg-[color:var(--admin-tile)]" style={{ width: `${Math.min(100, (r.seatsUsed / r.seatsPurchased) * 100)}%` }} />
            </span>
          ) : null}
        </div>
      ),
    },
    { key: "rate", header: "Per seat", numeric: true, sortValue: (r) => r.rateMinor, csv: (r) => (r.rateMinor == null ? "" : r.rateMinor / 100), cell: (r) => (r.rateMinor == null ? NONE : <span className="nums whitespace-nowrap">{inr(r.rateMinor)}</span>) },
    { key: "price", header: "Price ex GST", numeric: true, sortValue: (r) => r.priceMinor, csv: (r) => r.priceMinor / 100, cell: (r) => <span className="nums whitespace-nowrap">{inr(r.priceMinor)}</span> },
    {
      key: "gst", header: "GST", numeric: true, sortValue: (r) => r.gstMinor, csv: (r) => (r.gstType ? `${r.gstType} ${r.gstMinor / 100}` : ""),
      cell: (r) => (r.gstType ? (
        <div className="whitespace-nowrap">
          <p className="nums">{inr(r.gstMinor)}</p>
          <p className="text-xs whitespace-nowrap text-text-subtle">{r.gstType === "CGST + SGST" ? "CGST+SGST" : r.gstType}</p>
        </div>
      ) : NONE),
    },
    { key: "total", header: "Total paid", numeric: true, sortValue: (r) => r.totalMinor, csv: (r) => r.totalMinor / 100, cell: (r) => <span className={cn("nums whitespace-nowrap font-medium", r.state !== "paid" && "text-text-subtle")} title={r.state !== "paid" ? "Still to pay" : undefined}>{inr(r.totalMinor)}</span> },
    { key: "number", header: "Invoice no.", sortValue: (r) => r.invoiceNumber, csv: (r) => r.invoiceNumber ?? "", cell: (r) => (r.invoiceNumber ? <span className="nums whitespace-nowrap">{r.invoiceNumber}</span> : NONE) },
    { key: "date", header: "Invoice date", sortValue: (r) => r.date, csv: (r) => (r.date ? r.date.slice(0, 10) : ""), cell: (r) => <span className="nums whitespace-nowrap">{day(r.date) ?? "—"}</span> },
    {
      key: "status", header: "Status", fixed: true, sortValue: (r) => r.state, csv: (r) => (r.state === "paid" ? "Paid" : r.state === "pending" ? "Pending" : "Cancelled"),
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) =>
        r.docHref ? (
          <div className="flex items-center gap-1 whitespace-nowrap">
            <ViewDocButton view={{ label: "View invoice", href: r.docHref, title: `College invoice ${r.invoiceNumber} · ${r.collegeName}` }} className={ICON_BTN}>
              <Eye aria-hidden className="size-4" />
              <span className="sr-only">View invoice {r.invoiceNumber}</span>
            </ViewDocButton>
            <a href={r.docHref} {...NEW_TAB_ATTRS} title="Download invoice" aria-label={`Download invoice ${r.invoiceNumber}${NEW_TAB_HINT}`} className={ICON_BTN}>
              <Download aria-hidden className="size-4" />
            </a>
          </div>
        ) : (
          <StatusBadge tone={r.state === "pending" ? "warning" : "neutral"} label={r.state === "pending" ? "Pending" : r.state === "paid" ? "Paid, no invoice" : "Cancelled"} />
        ),
    },
  ];

  return (
    <SmartTable
      caption="College invoices"
      columns={columns}
      rows={shown}
      rowKey={(r) => r.id}
      storageKey="college-billing-invoices-v1"
      pageSize={10}
      initialSort={[{ key: "date", dir: "desc" }]}
      exportName="College invoices"
      searchText={(r) => `${r.collegeName} ${r.collegeCode ?? ""} ${r.invoiceNumber ?? ""}`}
      searchPlaceholder="Search college, code, invoice"
      empty="No college invoices match."
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
          <Pills label="Status" value={f.status} options={[["", "All"], ["paid", "Paid"], ["pending", "Pending"]] as const} counts={counts} onPick={(v) => pick("status", v)} />
          <CollegePick colleges={colleges} value={f.college} onPick={(v) => pick("college", v)} />
          <div role="group" aria-label="Invoice date" className="inline-flex flex-wrap items-center gap-2 text-sm">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">From</span>
              <DateInput value={f.from} max={f.to || undefined} onChange={(e) => pick("from", e.target.value)} aria-label="Invoice date from" className={DATE} />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-text-subtle">To</span>
              <DateInput value={f.to} min={f.from || undefined} onChange={(e) => pick("to", e.target.value)} aria-label="Invoice date to" className={DATE} />
            </label>
            {f.from || f.to ? (
              <button type="button" onClick={() => setF((p) => ({ ...p, from: "", to: "" }))} className={cn("min-h-8 rounded px-2 text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
                Clear dates
              </button>
            ) : null}
          </div>
        </div>
      }
    />
  );
}

/* ── Tab 2: College Bonus ────────────────────────────────────────── */

const bandText = (bandId: string | null) => (bandId ? `${BAND_NAME[bandId as keyof typeof BAND_NAME] ?? bandId} · ${BAND_RANGE[bandId] ?? ""}`.replace(/ · $/, "") : "No band");

/** The candidates behind one college's bonus; each completed count opens that candidate's internships and jobs. */
function CandidatesDialog({ row, onClose }: { row: BonusCollegeRow; onClose: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const key = (c: BonusCandidate, i: number) => c.internId ?? `x${i}`;
  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{row.collegeName}: bonus by candidate</DialogTitle>
          <DialogDescription>
            {n(row.candidates.length)} {row.candidates.length === 1 ? "candidate" : "candidates"} earned {inr(row.earnedMinor)}. {inr(row.paidOutMinor)} paid out{row.rolledOverMinor ? `, ${inr(row.rolledOverMinor)} rolled over` : ""}, {inr(row.eligibleMinor)} eligible now.
          </DialogDescription>
        </DialogHeader>
        {row.candidates.length === 0 ? (
          <p className="text-sm text-text-subtle">No candidate from this college has completed an internship or job yet.</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Candidates who earned {row.collegeName} a bonus</caption>
            <thead>
              <tr className="border-b border-[color:var(--admin-rule)] text-left text-text-subtle">
                <th scope="col" className="py-2 pr-3 font-normal">Candidate</th>
                <th scope="col" className="py-2 pr-3 text-right font-normal">Completed</th>
                <th scope="col" className="py-2 pr-3 font-normal">Band</th>
                <th scope="col" className="py-2 text-right font-normal">Bonus</th>
              </tr>
            </thead>
            <tbody>
              {row.candidates.map((c, i) => {
                const k = key(c, i);
                const open = openId === k;
                return (
                  <tr key={k} className="border-b border-[color:var(--admin-rule)] align-top last:border-b-0">
                    <td className="py-2.5 pr-3">
                      {c.internId ? <Link href={`/admin/interns/${encodeURIComponent(c.internId)}`} className={LINK}>{c.name}</Link> : <span>{c.name}</span>}
                      {open ? (
                        <ul id={`done-${k}`} className="mt-2 space-y-1 text-xs text-text-subtle">
                          {c.completions.map((x, j) => (
                            <li key={j} className="flex justify-between gap-3">
                              <span className="truncate">{x.role || "Internship"} · {formatDate(x.completedAt)}</span>
                              <span className="nums shrink-0">{inr(x.bonusMinor)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-3 text-right">
                      <button type="button" aria-expanded={open} aria-controls={`done-${k}`} onClick={() => setOpenId(open ? null : k)} className={cn(LINK, "nums min-h-8 px-1 underline decoration-dotted touch:min-h-11")} aria-label={`${c.completions.length} completed by ${c.name}: ${open ? "hide" : "show"} them`}>
                        {c.completions.length}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{bandText(c.bandId)}</td>
                    <td className="nums py-2.5 text-right whitespace-nowrap font-medium">{inr(c.bonusMinor)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </DialogContent>
    </Dialog>
  );
}

const toMinor = (text: string): number | null => {
  const t = text.replace(/[,\s₹]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
};

/** Log bonus payment: eligible (read only), Pay now (full or part), the bank reference, Mark paid. */
function PayDialog({ row, onClose, onSaved }: { row: BonusCollegeRow; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const [amount, setAmount] = useState(row.request ? (Math.min(row.request.amountMinor, row.eligibleMinor) / 100).toString() : "");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = toMinor(amount);
  const amountErr = amount && (minor == null ? "Enter a plain amount, up to two decimals." : minor <= 0 ? "Enter an amount above zero." : minor > row.eligibleMinor ? `At most ${inr(row.eligibleMinor)}, the eligible bonus.` : null);
  const ok = minor != null && minor > 0 && minor <= row.eligibleMinor && reference.trim().length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    const res = await csrfFetch("/api/admin/finance/colleges/bonus-payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collegeId: row.collegeId, amountMinor: minor, referenceId: reference.trim() }) }).catch(() => null);
    setBusy(false);
    if (!res) return setError("Couldn't reach the server. Try again.");
    if (res.status === 403) return setError("You need the Accounts permission to log payments.");
    const out = (await res.json().catch(() => null)) as { error?: string; remainingMinor?: number } | null;
    if (!res.ok) return setError(out?.error ?? "Could not save.");
    onSaved(`${inr(minor!)} paid to ${row.collegeName}. ${inr(out?.remainingMinor ?? row.eligibleMinor - minor!)} bonus left.`);
  }

  return (
    <Dialog open onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>Log bonus payment</DialogTitle>
            <DialogDescription>{row.collegeName}{row.request ? ` asked for ${inr(row.request.amountMinor)} on ${formatDate(row.request.requestedAt)}.` : " has not asked for a withdrawal."}</DialogDescription>
          </DialogHeader>
          <div className="flex items-baseline justify-between rounded-md border border-[color:var(--admin-rule)] px-3 py-2.5 text-sm">
            <span className="text-text-subtle">Eligible bonus</span>
            <span className="nums text-base font-semibold">{inr(row.eligibleMinor)}</span>
          </div>
          <div>
            <label htmlFor={`${uid}-amt`} className="mb-1 block text-sm font-medium">Pay now (₹)</label>
            <input id={`${uid}-amt`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={Boolean(amountErr)} aria-describedby={`${uid}-amt-hint`} className={cn(FIELD, "nums")} disabled={busy} autoFocus />
            <p id={`${uid}-amt-hint`} className={cn("mt-1 text-xs", amountErr ? "text-danger" : "text-text-subtle")}>
              {amountErr || (minor && minor < row.eligibleMinor ? `Part payment: ${inr(row.eligibleMinor - minor)} stays eligible.` : "The full bonus or part of it.")}
            </p>
          </div>
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Payment reference ID</label>
            <input id={`${uid}-ref`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" placeholder="Bank UTR" className={cn(FIELD, "font-mono")} disabled={busy} />
          </div>
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter className="gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline" })}>Cancel</button>
            <button type="submit" disabled={!ok || busy} className={buttonClass({ variant: "primary" })}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Mark paid
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CollegeBonusTable({ rows, colleges, canWrite }: { rows: BonusCollegeRow[]; colleges: College[]; canWrite: boolean }) {
  const router = useRouter();
  const focus = useReturnFocus();
  const [f, setF] = useState<BonusFilter>(NO_BONUS_FILTER);
  const [who, setWho] = useState<BonusCollegeRow | null>(null);
  const [pay, setPay] = useState<BonusCollegeRow | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const shown = useMemo(() => filterBonusRows(rows, f), [rows, f]);
  const counts = useMemo(() => bonusCounts(rows, f), [rows, f]);
  const close = () => { setWho(null); setPay(null); focus.restore(); };

  const columns: SmartColumn<BonusCollegeRow>[] = [
    { key: "college", header: "College", fixed: true, sortValue: (r) => r.collegeName, csv: (r) => r.collegeName, cell: (r) => collegeLink(r.collegeId, r.collegeName) },
    { key: "paid", header: "Total paid", numeric: true, sortValue: (r) => r.paidMinor, csv: (r) => r.paidMinor / 100, cell: (r) => <span className="nums whitespace-nowrap">{r.paidMinor ? inr(r.paidMinor) : "₹0"}</span> },
    { key: "seats", header: "Total seats", numeric: true, sortValue: (r) => r.seats, csv: (r) => r.seats, cell: (r) => <span className="nums">{n(r.seats)}</span> },
    {
      key: "eligible", header: "Eligible bonus", numeric: true, sortValue: (r) => r.eligibleMinor, csv: (r) => r.eligibleMinor / 100,
      cell: (r) => (
        <div className="flex flex-col items-end">
          <button type="button" onClick={() => { focus.remember(); setWho(r); }} className={cn(LINK, "nums min-h-8 whitespace-nowrap touch:min-h-11", r.eligibleMinor > 0 ? "text-foreground" : "text-text-subtle")} aria-label={`${inr(r.eligibleMinor)} eligible: see the ${r.candidates.length} candidates behind ${r.collegeName}'s bonus`}>
            {inr(r.eligibleMinor) || "₹0"}
          </button>
          {r.earnedMinor > 0 ? (
            // Of everything earned: the part paid out or rolled over, then what is still eligible.
            <span className="mt-0.5 flex h-1 w-20 overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${inr(r.earnedMinor - r.eligibleMinor)} of ${inr(r.earnedMinor)} earned already paid out or rolled over`}>
              <span className="h-full bg-[color:var(--admin-tile)] opacity-40" style={{ width: `${Math.min(100, ((r.earnedMinor - r.eligibleMinor) / r.earnedMinor) * 100)}%` }} />
              <span className="h-full flex-1 bg-[color:var(--admin-tile)]" />
            </span>
          ) : null}
          <span className="mt-0.5 text-xs text-text-subtle nums">{n(r.candidates.length)} {r.candidates.length === 1 ? "candidate" : "candidates"}</span>
        </div>
      ),
    },
    {
      key: "request", header: "Withdrawal requested", sortValue: (r) => (r.request ? 1 : 0), csv: (r) => (r.request ? `Requested ${r.request.amountMinor / 100}` : "Not requested yet"),
      cell: (r) => (r.request ? (
        <div className="whitespace-nowrap">
          <StatusBadge tone="warning" label="Requested" />
          <p className="mt-0.5 text-xs text-text-subtle nums">{inr(r.request.amountMinor)}</p>
        </div>
      ) : <span className="whitespace-nowrap text-text-subtle">Not requested yet</span>),
    },
    { key: "requestedAt", header: "Requested on", sortValue: (r) => r.request?.requestedAt ?? null, csv: (r) => r.request?.requestedAt.slice(0, 10) ?? "", cell: (r) => (r.request ? <span className="nums whitespace-nowrap">{formatDate(r.request.requestedAt)}</span> : NONE) },
    {
      key: "action", header: "Payment", fixed: true,
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) =>
        canWrite && r.eligibleMinor > 0 ? (
          <button type="button" onClick={() => { focus.remember(); setSaved(null); setPay(r); }} className={cn(buttonClass({ variant: r.request ? "primary" : "outline", size: "sm" }), "whitespace-nowrap")}>
            Log bonus payment
          </button>
        ) : r.eligibleMinor > 0 ? <span className="text-xs text-text-subtle">Accounts permission needed</span> : <span className="text-xs text-text-subtle">Nothing to pay</span>,
    },
  ];

  return (
    <div className="space-y-2">
      <p role="status" className={saved ? "text-sm text-text-subtle" : "sr-only"}>{saved}</p>
      <SmartTable
        caption="College bonus"
        columns={columns}
        rows={shown}
        rowKey={(r) => r.collegeId}
        storageKey="college-billing-bonus-v1"
        pageSize={10}
        initialSort={[{ key: "request", dir: "desc" }, { key: "eligible", dir: "desc" }]}
        exportName="College bonus"
        searchText={(r) => `${r.collegeName} ${r.candidates.map((c) => c.name).join(" ")}`}
        searchPlaceholder="Search college or candidate"
        empty="No colleges match."
        toolbar={
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
            <Pills label="Withdrawal" value={f.request} options={[["", "All"], ["requested", "Requested"], ["none", "Not requested"]] as const} counts={counts.request} onPick={(v) => setF((p) => ({ ...p, request: v }))} />
            <Pills label="Bonus" value={f.balance} options={[["", "All"], ["due", "Bonus to pay"], ["nil", "Nothing to pay"]] as const} counts={counts.balance} onPick={(v) => setF((p) => ({ ...p, balance: v }))} />
            <CollegePick colleges={colleges} value={f.college} onPick={(v) => setF((p) => ({ ...p, college: v }))} />
          </div>
        }
      />
      {who ? <CandidatesDialog row={who} onClose={close} /> : null}
      {pay ? <PayDialog row={pay} onClose={close} onSaved={(t) => { close(); setSaved(t); router.refresh(); }} /> : null}
    </div>
  );
}

/* ── Tab 3: College Bonus Withdrawals ────────────────────────────── */

const W_TONE: Record<WithdrawalRow["status"], StatusTone> = { paid: "success", requested: "warning", rejected: "neutral", failed: "danger" };
const W_LABEL: Record<WithdrawalRow["status"], string> = { paid: "Paid", requested: "Requested", rejected: "Declined", failed: "Failed" };

export function CollegeWithdrawalsTable({ rows, colleges }: { rows: WithdrawalRow[]; colleges: College[] }) {
  const [f, setF] = useState<WithdrawalFilter>(NO_WITHDRAWAL_FILTER);
  const shown = useMemo(() => filterWithdrawals(rows, f), [rows, f]);
  const counts = useMemo(() => withdrawalCounts(rows, f), [rows, f]);
  const columns: SmartColumn<WithdrawalRow>[] = [
    { key: "college", header: "College", fixed: true, sortValue: (r) => r.collegeName, csv: (r) => r.collegeName, cell: (r) => collegeLink(r.collegeId, r.collegeName) },
    { key: "amount", header: "Amount paid", numeric: true, sortValue: (r) => r.amountMinor, csv: (r) => r.amountMinor / 100, cell: (r) => <span className={cn("nums whitespace-nowrap", r.status === "paid" ? "font-medium" : "text-text-subtle")}>{inr(r.amountMinor)}</span> },
    { key: "remaining", header: "Bonus left after", numeric: true, sortValue: (r) => r.remainingMinor, csv: (r) => (r.remainingMinor == null ? "" : r.remainingMinor / 100), cell: (r) => (r.remainingMinor == null ? NONE : <span className="nums whitespace-nowrap">{inr(r.remainingMinor) || "₹0"}</span>) },
    { key: "requested", header: "Requested on", sortValue: (r) => r.requestedAt, csv: (r) => r.requestedAt?.slice(0, 10) ?? "Not requested", cell: (r) => (r.requestedAt ? <span className="nums whitespace-nowrap">{formatDate(r.requestedAt)}</span> : <span className="whitespace-nowrap text-text-subtle">Not requested</span>) },
    { key: "paidAt", header: "Paid on", sortValue: (r) => r.paidAt, csv: (r) => r.paidAt?.slice(0, 10) ?? "", cell: (r) => (r.paidAt ? <span className="nums whitespace-nowrap">{formatDate(r.paidAt)}</span> : NONE) },
    { key: "reference", header: "Payment reference ID", sortValue: (r) => r.referenceId, csv: (r) => r.referenceId ?? "", cell: (r) => (r.referenceId ? <code className="font-mono text-[13px]">{r.referenceId}</code> : NONE) },
    {
      key: "status", header: "Status", fixed: true, sortValue: (r) => r.status, csv: (r) => `${W_LABEL[r.status]}${r.notes ? `: ${r.notes}` : ""}`,
      cell: (r) => (
        <div className="max-w-[16rem]">
          <StatusBadge tone={W_TONE[r.status]} label={W_LABEL[r.status]} />
          {r.notes ? <p className="mt-0.5 text-xs text-text-subtle">{r.notes}</p> : null}
        </div>
      ),
    },
  ];
  return (
    <SmartTable
      caption="College bonus withdrawals"
      columns={columns}
      rows={shown}
      rowKey={(r) => r.id}
      storageKey="college-billing-withdrawals-v1"
      pageSize={10}
      initialSort={[]}
      exportName="College bonus withdrawals"
      searchText={(r) => `${r.collegeName} ${r.referenceId ?? ""} ${r.notes ?? ""}`}
      searchPlaceholder="Search college or reference"
      empty="No bonus withdrawals yet."
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
          <Pills label="Status" value={f.status} options={[["", "All"], ["paid", "Paid"], ["requested", "Requested"], ["rejected", "Declined"], ["failed", "Failed"]] as const} counts={counts} onPick={(v) => setF((p) => ({ ...p, status: v }))} />
          <CollegePick colleges={colleges} value={f.college} onPick={(v) => setF((p) => ({ ...p, college: v }))} />
        </div>
      }
    />
  );
}
