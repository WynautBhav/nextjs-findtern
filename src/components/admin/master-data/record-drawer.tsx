"use client";

import { ArrowUpRight, Bell, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useConfirm } from "@/components/app/use-confirm";
import { DialogExport } from "@/components/admin/dialog-export";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import { historyText, shortDay, type CallNo, type FollowUpTarget } from "@/lib/admin/follow-ups";
import { TAB_TARGET, nudgeOutcome, nudgeTotal, type AnyRow, type ColumnDef, type TabKey } from "@/lib/admin/master-data-pure";
import { istStamp } from "@/lib/college/master-row";
import { cn } from "@/lib/utils";

import { CallDialog } from "./call-dialog";
import { FollowUpMarks } from "./follow-up-marks";

type History = { status: string; note: string | null; at: string; calledAt: string | null; by: string | null }[];

const FIELD = "w-full rounded-xl border border-ink-200 bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
const BTN = "inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 touch:h-11";
const HIDE = new Set(["name", "company", "followUp", "followUpNote", "followUpAt", "nudges", "lastNudgedAt"]);

/** One line of the window as the CSV holds it: the section it sits in, the field and its value as shown. */
type ExportRow = { section: string; field: string; value: string };
const EXPORT_COLUMNS = [
  { header: "Section", value: (r: ExportRow) => r.section },
  { header: "Field", value: (r: ExportRow) => r.field },
  { header: "Value", value: (r: ExportRow) => r.value },
];
const groupsOf = (columns: ColumnDef<AnyRow>[]) => [...Map.groupBy(columns.filter((c) => !HIDE.has(c.key)), (c) => c.group)];

/** Email and phone for the person the window names (mandatory in the admin views); a college shows its TPO's. */
export function contactOf(row: AnyRow): string | null {
  const pair = (email: string | null, phone: string | null) => `${email || "No email"} · ${phone || "No phone"}`;
  if ("tpoEmail" in row) return row.tpoName || row.tpoEmail || row.tpoPhone ? `TPO ${[row.tpoName, pair(row.tpoEmail, row.tpoPhone)].filter(Boolean).join(" · ")}` : "No TPO contact";
  return [("contact" in row ? row.contact : null), pair(row.email, row.phone)].filter(Boolean).join(" · ");
}

export type DrawerRecord = { row: AnyRow; title: string; sub: string; href: string | null };

/**
 * One record, every field: its calls (Call 1 and Call 2; a chip opens the call's date and note), its nudges (the Nudge
 * number and the last nudge, with the Nudge button) and the call history. Colleges show their fields only. A floating
 * window with the dashboard pop-up's deep green head: the fields in their column groups (numbers as tiles), and for a
 * person the calls, nudges and history in a side column on wide screens.
 */
export function RecordDrawer({ tab, record, columns, canWrite, canNudge, onClose }: { tab: TabKey; record: DrawerRecord | null; columns: ColumnDef<AnyRow>[]; canWrite: boolean; canNudge: boolean; onClose: () => void }) {
  return (
    <Dialog open={record !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[calc(100dvh-1.5rem)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-[1.75rem] border-0 bg-background p-0 shadow-[0_30px_80px_-20px_rgb(4_29_23/0.55),0_2px_6px_rgb(4_29_23/0.12)]",
          record && TAB_TARGET[tab] ? "sm:max-w-[min(64rem,calc(100%-3rem))]" : "sm:max-w-[min(46rem,calc(100%-3rem))]",
        )}
      >
        {record ? <Body key={record.row.id} tab={tab} record={record} columns={columns} canWrite={canWrite} canNudge={canNudge} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ tab, record, columns, canWrite, canNudge }: { tab: TabKey; record: DrawerRecord; columns: ColumnDef<AnyRow>[]; canWrite: boolean; canNudge: boolean }) {
  const target = TAB_TARGET[tab];
  return target ? <PersonBody target={target} record={record} columns={columns} canWrite={canWrite} canNudge={canNudge} /> : <Shell record={record} columns={columns} />;
}

function PersonBody({ target, record, columns, canWrite, canNudge }: { target: FollowUpTarget; record: DrawerRecord; columns: ColumnDef<AnyRow>[]; canWrite: boolean; canNudge: boolean }) {
  const router = useRouter();
  const { ask, dialog } = useConfirm();
  const { row } = record;
  const fu = "followUp" in row ? row.followUp : { call1: null, call2: null };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [nudge, setNudge] = useState<{ title: string; message: string } | null>(null);
  const [calling, setCalling] = useState<CallNo | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    csrfFetch(`/api/admin/follow-ups?type=${target}&id=${encodeURIComponent(row.id)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(r.status === 403 ? "Your role can't see this history." : j.error ?? `History didn't load (${r.status}).`);
        return j as { history: History };
      })
      .then((j) => { if (live) { setHistory(j.history); setHistoryError(null); } })
      .catch((e: unknown) => { if (live) { setHistory(null); setHistoryError(e instanceof Error && !/fetch/i.test(e.message) ? e.message : "History didn't load. Check your connection."); } });
    return () => { live = false; };
  }, [target, row.id, reload]);

  async function sendNudge(e: React.FormEvent) {
    e.preventDefault();
    if (!nudge) return;
    const ok = await ask({ title: `Nudge ${record.title}?`, body: "They get an in-app notification and an email now.", confirmLabel: "Send nudge", destructive: false });
    if (!ok) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await csrfFetch("/api/admin/nudge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target, id: row.id, title: nudge.title, message: nudge.message }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ text: j.error ?? `Not sent (${res.status}).`, bad: true });
      setMsg({ text: nudgeOutcome(j), bad: !j.inApp || j.emailFailed });
      if (j.inApp) setNudge(null);
      router.refresh();
    } catch {
      setMsg({ text: "Network problem. Nothing was sent.", bad: true });
    } finally {
      setBusy(false);
    }
  }

  const nudges = "nudges" in row ? row.nudges : null;
  const extra: ExportRow[] = [
    { section: "Follow-up", field: "Call 1", value: fu.call1 ? `done ${shortDay(fu.call1.at)}` : "not yet" },
    { section: "Follow-up", field: "Call 2", value: fu.call2 ? `done ${shortDay(fu.call2.at)}` : "not yet" },
    ...(nudges ? [{ section: "Nudges", field: "Nudge number", value: String(nudgeTotal(nudges)) }, { section: "Nudges", field: "Last nudge", value: nudges.last ? istStamp(nudges.last) : "-" }] : []),
    ...(history ?? []).map((h) => ({ section: "History", field: historyText(h), value: h.note ?? "" })),
  ];
  return (
    <Shell record={record} columns={columns} extra={extra} aside={<>
      {dialog}
      <CallDialog target={target} id={row.id} name={record.title} contact={contactOf(row)} f={fu} call={calling} onClose={() => setCalling(null)} onSaved={(text) => { setMsg({ text, bad: false }); setReload((n) => n + 1); router.refresh(); }} />
      {msg ? <p role={msg.bad ? "alert" : "status"} className={cn("rounded-xl px-3 py-2 text-sm", msg.bad ? "bg-[color:var(--color-danger)]/10 text-[color:var(--color-danger)]" : "bg-brand-50 text-brand-800")}>{msg.text}</p> : null}

      <section aria-labelledby="fu-head">
        <h3 id="fu-head" className="text-base font-semibold text-foreground">Follow-up</h3>
        <div className="mt-3"><FollowUpMarks f={fu} canWrite={canWrite} busy={busy} onOpen={(n) => { setMsg(null); setCalling(n); }} name={record.title} /></div>
        {canWrite ? <p className="mt-2 text-sm text-text-subtle">Pick a call to set its date and note.</p> : null}
      </section>

      {nudges ? (
        <section aria-labelledby="nudge-head">
          <div className="flex items-center justify-between gap-3">
            <h3 id="nudge-head" className="text-base font-semibold text-foreground">Nudges</h3>
            {canNudge && !nudge ? (
              <button type="button" onClick={() => setNudge({ title: "A quick nudge from Findtern", message: "" })} className={cn(BTN, "h-9 border border-ink-200 px-3 text-foreground hover:bg-[color:var(--admin-panel-2)]")}>
                <Bell className="size-4" aria-hidden /> Nudge
              </button>
            ) : null}
          </div>
          <dl className="mt-2 divide-y divide-[color:var(--admin-rule)] text-sm">
            <div className="grid grid-cols-[7rem_1fr] gap-3 py-2 sm:grid-cols-[9.5rem_1fr]">
              <dt className="text-text-subtle">Nudge number</dt>
              <dd className="nums text-foreground">{nudgeTotal(nudges)}</dd>
            </div>
            <div className="grid grid-cols-[7rem_1fr] gap-3 py-2 sm:grid-cols-[9.5rem_1fr]">
              <dt className="text-text-subtle">Last nudge</dt>
              <dd className={cn("nums", nudges.last ? "text-foreground" : "text-text-subtle")}>{nudges.last ? istStamp(nudges.last) : "-"}</dd>
            </div>
          </dl>
          {nudge ? (
            <form onSubmit={sendNudge} className="mt-3 space-y-3">
              <label className="block text-sm text-text-subtle">Title<input required maxLength={200} value={nudge.title} onChange={(e) => setNudge({ ...nudge, title: e.target.value })} className={cn(FIELD, "mt-1 h-10")} /></label>
              <label className="block text-sm text-text-subtle">Message<textarea required maxLength={4000} rows={3} value={nudge.message} onChange={(e) => setNudge({ ...nudge, message: e.target.value })} className={cn(FIELD, "mt-1 py-2")} /></label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setNudge(null)} className={cn(BTN, "text-foreground hover:bg-[color:var(--admin-panel-2)]")}>Cancel</button>
                <button type="submit" disabled={busy} className={cn(BTN, "bg-primary text-white hover:bg-primary-hover")}>{busy ? "Sending…" : "Send nudge"}</button>
              </div>
            </form>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="hist-head">
        <h3 id="hist-head" className="text-base font-semibold text-foreground">History</h3>
        {historyError ? (
          <p role="alert" className="mt-2 text-sm text-[color:var(--color-danger)]">
            {historyError}{" "}
            <button type="button" onClick={() => { setHistoryError(null); setReload((n) => n + 1); }} className="font-medium text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring">Try again</button>
          </p>
        ) : history === null ? (
          <p className="mt-2 text-sm text-text-subtle">Loading…</p>
        ) : history.length === 0 ? (
          <p className="mt-2 text-sm text-text-subtle">No calls yet.</p>
        ) : (
          <ol className="mt-2 space-y-3">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="rounded-xl bg-[color:var(--admin-panel-2)] px-3 py-2.5 text-sm">
                <p className="nums font-medium text-foreground">{historyText(h)}</p>
                {h.note ? <p className="mt-1 whitespace-pre-line break-words text-foreground">{h.note}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </>} />
  );
}

/** The fields in their column groups, each group one grid of label over value (three across on wider screens). */
function Details({ row, columns }: { row: AnyRow; columns: ColumnDef<AnyRow>[] }) {
  return (
    <div className="space-y-7">
      {groupsOf(columns).map(([group, cols]) => {
        const id = `facts-${group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        return (
          <section key={group} aria-labelledby={id}>
            <h3 id={id} className="text-base font-semibold text-foreground">{group}</h3>
            <dl className="mt-1 grid grid-cols-2 gap-x-6 sm:grid-cols-3">
              {cols.map((c) => {
                const v = c.text(row);
                const muted = !v || (c.kind === "number" && v === "0");
                return (
                  <div key={c.key} className="min-w-0 border-b border-[color:var(--admin-rule)] py-3">
                    <dt className="text-[0.8125rem] leading-snug text-text-subtle">{c.label}</dt>
                    <dd className={cn("nums mt-1 break-words font-medium", c.kind === "number" ? "text-lg leading-tight" : "text-[0.9375rem]", muted ? "text-text-subtle" : "text-foreground")}>{v || "-"}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
        );
      })}
    </div>
  );
}

/** The head (name, sub line, link to the full record) and the scrolling body: the fields, and the side column when given. */
function Shell({ record, columns, aside, extra = [] }: { record: DrawerRecord; columns: ColumnDef<AnyRow>[]; aside?: React.ReactNode; extra?: ExportRow[] }) {
  const contact = contactOf(record.row);
  const college = "tpoEmail" in record.row;
  const rows: ExportRow[] = [
    { section: "Record", field: "Name", value: record.title },
    ...groupsOf(columns).flatMap(([group, cols]) => cols.map((c) => ({ section: group, field: c.label, value: c.text(record.row) || "-" }))),
    ...extra,
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="bg-[#0a3a2c] px-5 pb-5 pt-5 text-[#f2faf6] sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <DialogTitle className="text-balance text-xl font-medium leading-snug tracking-[-0.01em] text-[#f2faf6]">{record.title}</DialogTitle>
            <DialogDescription className="mt-0.5 break-words text-sm text-[#a9cbbd]">{college ? record.sub : contact}</DialogDescription>
            {college && contact ? <p className="break-words text-sm text-[#a9cbbd]">{contact}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
          <DialogExport name={record.title} rows={rows} columns={EXPORT_COLUMNS} className="rounded-full border-0 bg-white/10 text-[#f2faf6] hover:bg-white/20 hover:text-[#f2faf6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white touch:h-11" />
          <DialogClose className="grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-[#f2faf6] transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white touch:size-11">
            <X className="size-4" aria-hidden />
            <span className="sr-only">Close</span>
          </DialogClose>
          </div>
        </div>
        {record.href ? (
          <Link href={record.href} className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-sm font-medium text-[#f2faf6] transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white touch:h-11">
            Open full record <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
        {aside ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
            <Details row={record.row} columns={columns} />
            <div className="space-y-6 max-lg:order-first lg:border-l lg:border-[color:var(--admin-rule)] lg:pl-8">{aside}</div>
          </div>
        ) : (
          <Details row={record.row} columns={columns} />
        )}
      </div>
    </div>
  );
}
