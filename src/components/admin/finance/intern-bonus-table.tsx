"use client";

import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { BandTag, SmartTable, ViewDocButton, type SmartColumn } from "@/components/admin/finance/smart-table";
import { ReferenceCell } from "@/components/admin/finance/intern-refunds-table";
import { BAND_NAME } from "@/lib/admin/finance/data-set";
import { BONUS_REFERENCE_MAX, BONUS_STAGE_LABEL, type BonusBoardRow, type BonusStage } from "@/lib/admin/finance/intern-bonus";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const NONE = <span className="text-text-subtle">—</span>;
const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const BAND_RANGE = { standard: "0–6", skilled: "6–8", assured: "8–10" } as const;
const TONE: Record<BonusStage, StatusTone> = { pending: "neutral", upcoming: "warning", paid: "success" };
const ORDER: Record<BonusStage, number> = { upcoming: 0, pending: 1, paid: 2 };

type Filter = "all" | BonusStage;

const profileView = (r: BonusBoardRow) => ({ label: r.name, href: `/admin/interns/${encodeURIComponent(r.internId)}`, title: r.name });
const offerView = (r: BonusBoardRow) => ({ label: r.offer, href: `/admin/proposal-tracker/${encodeURIComponent(r.proposalId)}`, title: `Offer · ${r.name} · ${r.company ?? ""}` });
const companyView = (r: BonusBoardRow, company: string) => ({ label: company, href: `/admin/companies/${encodeURIComponent(r.employerId ?? "")}`, title: company });
const bandText = (r: BonusBoardRow) => (r.band ? `${BAND_NAME[r.band]} (${BAND_RANGE[r.band]})` : "No band");

function LogBonusDialog({ r, onClose, onSaved }: { r: BonusBoardRow; onClose: () => void; onSaved: (reference: string) => void }) {
  const uid = useId();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ref = reference.trim();
    if (ref.length < 4) return setError("Enter the bank, UPI or UTR reference ID.");
    if (!r.payoutId) return setError(r.blocked ?? "This bonus cannot be paid from here.");
    setBusy(true);
    setError(null);
    const res = await csrfFetch(`/api/admin/payouts/${encodeURIComponent(r.payoutId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "paid", referenceId: ref }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res?.ok) return setError(out?.error ?? "Could not save. Check your connection and try again.");
    onSaved(ref);
  }

  const facts: [string, React.ReactNode][] = [
    ["Name", r.name],
    ["Offer", <span key="o">{r.offer}<span className="block text-xs text-text-subtle">{r.company ?? ""}</span></span>],
    ["Band", bandText(r)],
    ["Completion status", r.completedAt ? `Completed ${formatDate(r.completedAt)}` : "Completed"],
  ];
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Log completion bonus</DialogTitle>
          <DialogDescription>Record a bonus already sent by bank or UPI.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <dl className="divide-y divide-[color:var(--admin-rule)] rounded-md border border-[color:var(--admin-rule)] text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[8.5rem_1fr] gap-3 px-3 py-2">
                <dt className="text-text-subtle">{k}</dt>
                <dd className="min-w-0 font-medium [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
            <div className="grid grid-cols-[8.5rem_1fr] items-baseline gap-3 px-3 py-2.5">
              <dt className="text-text-subtle">Pay</dt>
              <dd className="nums text-base font-semibold">{r.amountMinor !== null ? inr(r.amountMinor) : "—"}</dd>
            </div>
          </dl>
          <div>
            <label htmlFor={`${uid}-ref`} className="mb-1 block text-sm font-medium">Reference ID</label>
            <input id={`${uid}-ref`} value={reference} onChange={(x) => setReference(x.target.value)} maxLength={BONUS_REFERENCE_MAX} autoComplete="off" spellCheck={false} placeholder="UTR, UPI or bank reference" required className={cn(FIELD, "font-mono")} disabled={busy} autoFocus />
          </div>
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

/** Billing › Intern › Completion bonus: every internship hire, its bonus from Pending to Paid, and Log payment. */
export function BonusTable({ rows: initial, canWrite }: { rows: BonusBoardRow[]; canWrite: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [logging, setLogging] = useState<BonusBoardRow | null>(null);
  const [logged, setLogged] = useState<Record<string, { reference: string; at: string }>>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // A bonus logged here shows as Paid at once; the server copy replaces it on refresh.
  const rows = useMemo(
    () => initial.map((r) => (logged[r.proposalId] && r.status !== "paid" ? { ...r, status: "paid" as const, payoutStatus: "paid", canLog: false, blocked: null, reference: logged[r.proposalId].reference, paidAt: logged[r.proposalId].at } : r)),
    [initial, logged],
  );
  const counts = useMemo(() => {
    const c = { all: rows.length, pending: 0, upcoming: 0, paid: 0 };
    for (const r of rows) c[r.status] += 1;
    return c;
  }, [rows]);
  const list = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  const columns: SmartColumn<BonusBoardRow>[] = [
    { key: "name", header: "Name", fixed: true, sortValue: (r) => r.name, csv: (r) => r.name, cell: (r) => <ViewDocButton view={profileView(r)} className="block max-w-[11rem] truncate text-left" /> },
    { key: "offer", header: "Offer", sortValue: (r) => r.offer, csv: (r) => r.offer, cell: (r) => <ViewDocButton view={offerView(r)} className="block max-w-[12rem] truncate text-left font-normal" /> },
    { key: "band", header: "Band", sortValue: (r) => (r.band ? { standard: 1, skilled: 2, assured: 3 }[r.band] : null), csv: bandText, cell: (r) => <BandTag band={r.band} score={null} /> },
    { key: "company", header: "Company name", sortValue: (r) => r.company, csv: (r) => r.company ?? "", cell: (r) => (r.company && r.employerId ? <ViewDocButton view={companyView(r, r.company)} className="block max-w-[12rem] truncate text-left font-normal" /> : r.company ? <span className="block max-w-[12rem] truncate">{r.company}</span> : NONE) },
    {
      key: "completion", header: "Internship completion", sortValue: (r) => (r.completed ? 1 : 0), csv: (r) => (r.completed ? "Completed" : "Not completed"),
      cell: (r) => <StatusBadge tone={r.completed ? "success" : "neutral"} label={r.completed ? "Completed" : "Not completed"} dot={false} />,
    },
    { key: "completedOn", header: "Completed on", sortValue: (r) => r.completedAt, csv: (r) => r.completedAt?.slice(0, 10) ?? "", cell: (r) => (r.completedAt ? <span className="nums whitespace-nowrap">{formatDate(r.completedAt)}</span> : NONE) },
    { key: "amount", header: "Completion bonus", numeric: true, sortValue: (r) => r.amountMinor, csv: (r) => (r.amountMinor ?? 0) / 100, cell: (r) => (r.amountMinor === null ? NONE : inr(r.amountMinor)) },
    {
      key: "status", header: "Status", sortValue: (r) => ORDER[r.status], csv: (r) => BONUS_STAGE_LABEL[r.status],
      cell: (r) => (
        <span className={cn("inline-block rounded-full transition-colors duration-700 motion-reduce:transition-none", flash === r.proposalId && "bg-success-soft")}>
          <StatusBadge tone={TONE[r.status]} label={BONUS_STAGE_LABEL[r.status]} />
        </span>
      ),
    },
    { key: "paidOn", header: "Paid on", sortValue: (r) => r.paidAt, csv: (r) => r.paidAt?.slice(0, 10) ?? "", cell: (r) => (r.status === "paid" && r.paidAt ? <span className="nums whitespace-nowrap">{formatDate(r.paidAt)}</span> : NONE) },
    {
      key: "reference", header: "Reference", fixed: true, csv: (r) => r.reference ?? "",
      className: "sticky right-0 z-[1] bg-[color:var(--admin-panel)] shadow-[inset_1px_0_0_var(--admin-rule)]",
      cell: (r) => {
        if (r.status === "paid") return r.reference ? <ReferenceCell reference={r.reference} /> : <span className="text-xs text-text-subtle">No reference</span>;
        if (!canWrite) return NONE;
        return (
          <div className="max-w-[11rem]">
            <button type="button" disabled={!r.canLog} title={r.blocked ?? undefined} onClick={() => { setSaved(null); setLogging(r); }} className={cn(buttonClass({ variant: "outline", size: "sm" }), "whitespace-nowrap")}>
              Log payment
            </button>
            {r.status === "upcoming" && r.blocked ? <p className="mt-1 text-xs text-text-subtle">{r.blocked}</p> : null}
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
        rowKey={(r) => r.proposalId}
        caption="Completion bonuses"
        exportName="Completion bonus"
        storageKey="intern-bonus-v2"
        initialSort={[{ key: "status", dir: "asc" }, { key: "completedOn", dir: "desc" }]}
        searchText={(r) => `${r.name} ${r.email ?? ""} ${r.company ?? ""} ${r.offer} ${r.reference ?? ""}`}
        searchPlaceholder="Search name, company, offer, reference"
        empty={filter === "all" ? "No internship hire yet." : `No ${BONUS_STAGE_LABEL[filter as BonusStage].toLowerCase()} bonuses.`}
        toolbar={
          <div role="group" aria-label="Status" className="inline-flex max-w-full flex-wrap rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
            {pill("all", "All")}
            {pill("upcoming", "Upcoming")}
            {pill("pending", "Pending")}
            {pill("paid", "Paid")}
          </div>
        }
      />
      {logging ? (
        <LogBonusDialog
          r={logging}
          onClose={() => setLogging(null)}
          onSaved={(reference) => {
            const who = logging;
            setLogging(null);
            setLogged((m) => ({ ...m, [who.proposalId]: { reference, at: new Date().toISOString() } }));
            setFlash(who.proposalId);
            window.setTimeout(() => setFlash((f) => (f === who.proposalId ? null : f)), 1400);
            setSaved(`${who.amountMinor !== null ? inr(who.amountMinor) : "Bonus"} to ${who.name} logged as paid.`);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
