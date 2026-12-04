"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { EmployerPromoDialog, type EmployerChoice } from "@/components/admin/finance/employer-promo-dialog";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { useConfirm } from "@/components/app/use-confirm";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { PROMO_PRODUCT_LABEL, PROMO_STATUS_LABEL, type PromoRow, type PromoStatus } from "@/lib/admin/finance/employer-promo";
import { audienceLabel, splitPromos } from "@/lib/admin/finance/employer-promo-form";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useReturnFocus } from "@/components/ui/return-focus";

const n = (x: number) => x.toLocaleString("en-IN");
const NONE = <span className="text-text-subtle">—</span>;
const TONE: Record<PromoStatus, StatusTone> = { active: "success", inactive: "neutral", expired: "neutral" };
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const TEXT_ACTION = cn("inline-flex min-h-9 items-center rounded-sm px-2 text-sm font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-60 max-lg:min-h-11", FOCUS);

type View = "active" | "past";

/** "Used" opened (owner, 4 Dec 2026): every employer that used the code, newest first, with the discount it got. */
function UsedByDialog({ r, onClose }: { r: PromoRow; onClose: () => void }) {
  const uses = r.usedBy ?? [];
  const companies = new Set(uses.map((u) => u.employerId)).size;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{r.code}: used {n(uses.length)} {uses.length === 1 ? "time" : "times"}</DialogTitle>
          <DialogDescription>{n(companies)} {companies === 1 ? "employer" : "employers"}</DialogDescription>
        </DialogHeader>
        {uses.length === 0 ? (
          <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-6 text-center text-sm text-text-subtle">No employer has used this code yet.</p>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Employers who used {r.code}</caption>
            <thead className="text-left text-xs text-text-subtle">
              <tr className="border-b border-[color:var(--admin-rule)]">
                <th scope="col" className="py-2 pr-3 font-normal">Employer</th>
                <th scope="col" className="py-2 pr-3 font-normal">Used on</th>
                <th scope="col" className="py-2 text-right font-normal">Discount</th>
              </tr>
            </thead>
            <tbody>
              {uses.map((u, i) => (
                <tr key={`${u.employerId}-${u.orderId ?? i}`} className="border-b border-[color:var(--admin-rule)] last:border-0">
                  <td className="py-2 pr-3">
                    <Link href={`/admin/companies/${encodeURIComponent(u.employerId)}?tab=payments`} className={cn("font-medium underline-offset-2 hover:underline", FOCUS)}>{u.company}</Link>
                    {u.orderId ? <span className="block font-mono text-xs text-text-subtle">{u.orderId}</span> : null}
                  </td>
                  <td className="nums py-2 pr-3 whitespace-nowrap">{u.at ? formatDate(u.at) : "—"}</td>
                  <td className="nums py-2 text-right whitespace-nowrap">{u.discountMinor ? formatMoney(u.discountMinor, u.currency, { zeroLabel: false }) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Billing › Employers › Promo codes (owner sketches A and B, 4 Dec 2026): Active promo | Past promo | Create new promo on top,
 * then the list. Active rows can be edited or deactivated; past rows (inactive, expired) are history and have no action.
 * The rows are all loaded by the page, so switching views never reloads.
 */
export function EmployerPromoTable({ rows, employers, canWrite, today }: { rows: PromoRow[]; employers: EmployerChoice[]; canWrite: boolean; today: string }) {
  const router = useProgressRouter();
  const { ask, dialog } = useConfirm();
  const [view, setView] = useState<View>("active");
  const [create, setCreate] = useState(false);
  const [editing, setEditing] = useState<PromoRow | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [usedOf, setUsedOf] = useState<PromoRow | null>(null);
  const focus = useReturnFocus();
  // Each dialog: remember the button on open, give focus back on close.
  const openWith = (set: (v: boolean) => void) => (v: boolean) => { if (v) focus.remember(); set(v); if (!v) focus.restore(); };
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { active, past } = useMemo(() => splitPromos(rows), [rows]);

  async function deactivate(r: PromoRow) {
    const ok = await ask({
      title: `Deactivate ${r.code}?`,
      body: r.used > 0 ? `Nobody can use it from now on. The ${n(r.used)} ${r.used === 1 ? "use" : "uses"} so far stay as they are.` : "Nobody can use it from now on.",
      confirmLabel: "Deactivate",
    });
    if (!ok) return;
    setBusy(r.id);
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== r.id)));
    const res = await csrfFetch(`/api/admin/finance/employers/promo/${encodeURIComponent(r.id)}/deactivate`, { method: "POST" }).catch(() => null);
    setBusy(null);
    if (res?.ok) return router.refresh();
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    setErrors((e) => ({ ...e, [r.id]: !res ? "Couldn't reach the server. Try again." : res.status === 403 ? "You need permission to change transactions." : (out?.error ?? "Not saved. Try again.") }));
  }

  const columns = useMemo<SmartColumn<PromoRow>[]>(() => {
    const cols: SmartColumn<PromoRow>[] = [
      {
        key: "name",
        header: "Promo name",
        fixed: true,
        sortValue: (r) => r.code.toLowerCase(),
        csv: (r) => r.code,
        cell: (r) => (
          <span className="block min-w-0 max-w-64">
            <span className="block truncate text-sm font-medium text-foreground">{r.code}</span>
            {r.description ? <span className="block truncate text-xs text-text-subtle">{r.description}</span> : null}
          </span>
        ),
      },
      {
        key: "type",
        header: "Type",
        sortValue: (r) => (r.product ? PROMO_PRODUCT_LABEL[r.product] : ""),
        csv: (r) => `${r.product ? PROMO_PRODUCT_LABEL[r.product] : "—"} · ${audienceLabel(r.employers)}`,
        cell: (r) => (
          <span className="block min-w-0">
            <span className="block whitespace-nowrap">{r.product ? PROMO_PRODUCT_LABEL[r.product] : NONE}</span>
            <span className="block max-w-40 truncate text-xs text-text-subtle" title={r.employers.map((e) => e.name).join(", ") || undefined}>
              {audienceLabel(r.employers)}
            </span>
          </span>
        ),
      },
      { key: "status", header: "Status", sortValue: (r) => PROMO_STATUS_LABEL[r.status], cell: (r) => <StatusBadge tone={TONE[r.status]} label={PROMO_STATUS_LABEL[r.status]} /> },
      { key: "uses", header: "Uses", numeric: true, sortValue: (r) => r.maxUses, csv: (r) => (r.maxUses === null ? "No limit" : r.maxUses), cell: (r) => (r.maxUses === null ? <span className="text-text-subtle">No limit</span> : n(r.maxUses)) },
      {
        key: "used",
        header: "Used",
        numeric: true,
        sortValue: (r) => r.used,
        // The signature detail: a 2px line under the count, as long as the share of the cap already used.
        csv: (r) => `${r.used}${r.usedBy?.length ? ` (${[...new Set(r.usedBy.map((u) => u.company))].join("; ")})` : ""}`,
        cell: (r) => (
          <span className="inline-flex flex-col items-end gap-1">
            {r.used > 0 ? (
              <button type="button" onClick={() => { focus.remember(); setUsedOf(r); }} aria-label={`Used ${r.used} ${r.used === 1 ? "time" : "times"}: see the employers`} className={cn("nums rounded-sm font-medium underline decoration-dotted underline-offset-4 hover:decoration-solid", FOCUS)}>
                {n(r.used)}
              </button>
            ) : (
              <span>{n(r.used)}</span>
            )}
            {r.maxUses ? (
              <span aria-hidden className="block h-0.5 w-12 rounded-full bg-[color:var(--admin-rule)]">
                <span className="block h-full rounded-full bg-foreground" style={{ width: `${Math.min(100, (r.used / r.maxUses) * 100)}%` }} />
              </span>
            ) : null}
            {r.maxUses ? <span className="sr-only">of {n(r.maxUses)}</span> : null}
          </span>
        ),
      },
      { key: "discount", header: "Discount", numeric: true, sortValue: (r) => r.discountPercent, csv: (r) => `${r.discountPercent}%`, cell: (r) => `${r.discountPercent}%` },
      { key: "issued", header: "Date issued", sortValue: (r) => r.issuedAt, csv: (r) => (r.issuedAt ? formatDate(r.issuedAt) : ""), cell: (r) => (r.issuedAt ? <span className="whitespace-nowrap">{formatDate(r.issuedAt)}</span> : NONE) },
      { key: "expiry", header: "Date expiry", sortValue: (r) => r.expiresAt, csv: (r) => (r.expiresAt ? formatDate(r.expiresAt) : ""), cell: (r) => (r.expiresAt ? <span className="whitespace-nowrap">{formatDate(r.expiresAt)}</span> : NONE) },
    ];
    if (canWrite) {
      cols.push({
        key: "action",
        header: "Action",
        fixed: true,
        // Pinned right, as on Refunds: at 1440 the nine columns ran it off the card ("Deac…", browser pass 4 Dec).
        className: "sticky right-0 z-[1] whitespace-nowrap bg-[color:var(--admin-panel)] text-right shadow-[inset_1px_0_0_var(--admin-rule)]",
        cell: (r) =>
          r.status === "active" ? (
            <div className="flex flex-col items-end">
              <div className="flex items-center justify-end gap-1">
                <button type="button" className={TEXT_ACTION} onClick={() => { focus.remember(); setEditing(r); setEditOpen(true); }} aria-label={`Edit ${r.code}`}>
                  Edit
                </button>
                <button type="button" className={TEXT_ACTION} disabled={busy === r.id} onClick={() => void deactivate(r)} aria-label={`Deactivate ${r.code}`}>
                  Deactivate
                </button>
              </div>
              <p role="alert" className={errors[r.id] ? "mt-0.5 max-w-48 text-right text-xs text-danger" : "sr-only"}>
                {errors[r.id]}
              </p>
            </div>
          ) : null,
      });
    }
    return cols;
    // deactivate reads state through setters and `ask`; the list only needs to rebuild when what the cells draw changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWrite, busy, errors]);

  const tab = (key: View, label: string, count: number) => (
    <button
      type="button"
      aria-pressed={view === key}
      onClick={() => setView(key)}
      className={cn(
        "inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors max-lg:min-h-11",
        FOCUS,
        view === key ? "bg-[color:var(--admin-panel)] font-medium text-foreground shadow-[0_1px_2px_rgb(15_30_25/0.08)]" : "text-text-subtle hover:text-foreground",
      )}
    >
      {label}
      <span className="nums text-xs tabular-nums text-text-subtle">{count}</span>
    </button>
  );
  const list = view === "active" ? active : past;

  return (
    <div className="space-y-[var(--admin-gap)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Promo views" className="inline-flex gap-1 rounded-full bg-[color:var(--admin-panel-2)] p-1">
          {tab("active", "Active promo", active.length)}
          {tab("past", "Past promo", past.length)}
        </div>
        {canWrite ? (
          <button type="button" className={buttonClass({ variant: "primary", size: "md" })} onClick={() => { focus.remember(); setCreate(true); }}>
            <Plus className="size-4" aria-hidden />
            Create new promo
          </button>
        ) : null}
      </div>
      <SmartTable
        key={view}
        columns={columns}
        rows={list}
        rowKey={(r) => r.id}
        caption={view === "active" ? "Active promo codes" : "Past promo codes"}
        storageKey="employer-promo"
        exportName={view === "active" ? "employer-promo-active" : "employer-promo-past"}
        initialSort={[{ key: view === "active" ? "expiry" : "issued", dir: view === "active" ? "asc" : "desc" }]}
        searchText={(r) => [r.code, r.description, r.product ? PROMO_PRODUCT_LABEL[r.product] : "", PROMO_STATUS_LABEL[r.status], audienceLabel(r.employers), ...r.employers.map((e) => e.name)].join(" ")}
        searchPlaceholder="Search promo name, type, employer"
        pageSize={10}
        empty={view === "active" ? "No active promo codes. Create a promo to give a company a discount." : "No past promo codes. A code lands here when it expires or is switched off."}
      />
      <EmployerPromoDialog open={create} onOpenChange={openWith(setCreate)} editing={null} employers={employers} today={today} />
      <EmployerPromoDialog open={editOpen} onOpenChange={openWith(setEditOpen)} editing={editing} employers={employers} today={today} />
      {dialog}
      {usedOf ? <UsedByDialog r={usedOf} onClose={() => { setUsedOf(null); focus.restore(); }} /> : null}
    </div>
  );
}
