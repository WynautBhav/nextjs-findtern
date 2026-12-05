"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Lock, RotateCcw, Search } from "lucide-react";

import { FILTER_CONTROL } from "@/components/admin/filter-controls";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import { fill, overrideProblems, type FieldProblem } from "@/lib/mail-templates/core";
import { cn } from "@/lib/utils";

type Role = "employer" | "college" | "candidate" | "admin" | "everyone";
type Context = "drive" | "billing" | "general";

export type MailRow = {
  key: string;
  title: string;
  role: Role;
  context: Context;
  trigger: string;
  /** Default texts, placeholder form. */
  defaults: Record<string, string>;
  /** What the next send uses (saved words that still fit, else the default). */
  current: Record<string, string>;
  locked: string[];
  vars: Record<string, string>;
  /** Saved words that no longer fit their default: not being sent. */
  stale: string[];
  edited: boolean;
  savedAt: string | null;
};

const ROLES: { key: Role; label: string }[] = [
  { key: "employer", label: "Employers" },
  { key: "college", label: "Colleges" },
  { key: "candidate", label: "Candidates" },
  { key: "admin", label: "Findtern team" },
  { key: "everyone", label: "Any account" },
];
const CONTEXTS: { key: Context; label: string }[] = [
  { key: "drive", label: "Drive nudges" },
  { key: "billing", label: "Admin & invoice nudges" },
  { key: "general", label: "General & transactional" },
];

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SEG = cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors", FOCUS);
const SEG_ON = "bg-[color:var(--admin-panel)] font-medium text-foreground shadow-[0_1px_2px_rgb(15_30_25/0.08),0_2px_8px_-2px_rgb(15_30_25/0.12)]";
const AREA = "w-full resize-none [field-sizing:content] rounded-md border border-ink-300 bg-transparent px-3 py-2 text-sm leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60 aria-[invalid=true]:border-danger";

/** "lines.0" → "Paragraph 1". */
function fieldLabel(path: string): string {
  const [head, i] = path.split(".");
  const n = Number(i) + 1;
  return (
    { subject: "Subject", preheader: "Inbox preview text", heading: "Heading", greeting: "Greeting", status: "Status label", cta: "Button label", reason: "Footer note", lines: `Paragraph ${n}`, bullets: `Point ${n}` } as Record<string, string>
  )[head] ?? path;
}
const ORDER = ["subject", "preheader", "heading", "status", "greeting"];
const rank = (p: string) => {
  const i = ORDER.indexOf(p);
  if (i >= 0) return i;
  const [head, n] = p.split(".");
  return head === "lines" ? 10 + Number(n) : head === "bullets" ? 100 + Number(n) : head === "cta" ? 500 : 600;
};

/**
 * Admin › Mails. Left: every automated email by recipient, then by why it is sent. Right: the selected email's words
 * (layout, links and figures stay locked) beside the real email as it would go out with them. Its one detail of its
 * own: the text you are editing lights up in the preview, so you always see which words you are changing.
 */
export function MailsEditor({ rows, canEdit }: { rows: MailRow[]; canEdit: boolean }) {
  const [role, setRole] = useState<Role>("employer");
  const [context, setContext] = useState<Context | "">("");
  const [q, setQ] = useState("");
  const [key, setKey] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  // The address holds the open email (?key=...): deep links work, and the browser's Back returns to the list.
  useEffect(() => {
    const sync = () => {
      const k = new URLSearchParams(window.location.search).get("key");
      const row = k ? rows.find((r) => r.key === k) : null;
      if (row) {
        setRole(row.role);
        setKey(row.key);
      }
      setOpen(Boolean(row));
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [rows]);

  const byRole = useMemo(() => Object.fromEntries(ROLES.map((r) => [r.key, rows.filter((x) => x.role === r.key)])) as Record<Role, MailRow[]>, [rows]);
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return byRole[role].filter((r) => (!context || r.context === context) && (!needle || `${r.title} ${r.trigger}`.toLowerCase().includes(needle)));
  }, [byRole, role, context, q]);
  const selected = open ? (rows.find((r) => r.key === key) ?? null) : null;

  const [dirty, setDirty] = useState(false);
  const pick = (k: string) => {
    setKey(k);
    setDirty(false);
    setOpen(true);
    try {
      window.history.pushState(null, "", `?key=${encodeURIComponent(k)}`);
    } catch {}
    window.scrollTo({ top: 0 });
  };
  const back = () => {
    if (dirty && !window.confirm("Leave this email? Your unsaved words will be lost.")) return;
    setDirty(false);
    setOpen(false);
    try {
      window.history.pushState(null, "", window.location.pathname);
    } catch {}
  };

  return (
    <div>
      <section aria-label="Emails" className={cn("min-w-0 space-y-3", open && "hidden")}>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <nav aria-label="Recipient" className="inline-flex gap-1 rounded-full bg-[color:var(--admin-panel-2)] p-1">
            {ROLES.map((r) => (
              <button key={r.key} type="button" aria-pressed={role === r.key} onClick={() => setRole(r.key)} className={cn(SEG, role === r.key ? SEG_ON : "text-text-subtle hover:text-foreground")}>
                {r.label}
                <span className="nums rounded-full bg-[color:var(--admin-panel)] px-1.5 text-xs tabular-nums text-text-subtle">{byRole[r.key].length}</span>
              </button>
            ))}
          </nav>
        </div>
        <div role="group" aria-label="Why it is sent" className="flex flex-wrap gap-1.5">
          {[{ key: "" as const, label: "All" }, ...CONTEXTS].map((c) => {
            const n = c.key ? byRole[role].filter((r) => r.context === c.key).length : byRole[role].length;
            return (
              <button key={c.key || "all"} type="button" aria-pressed={context === c.key} disabled={!n} onClick={() => setContext(c.key)} className={cn("min-h-8 rounded-md border px-2.5 text-xs transition-colors disabled:opacity-40 touch:min-h-11", FOCUS, context === c.key ? "border-foreground bg-foreground text-background" : "border-[color:var(--admin-rule)] text-text-subtle hover:text-foreground")}>
                {c.label} <span className="nums tabular-nums">{n}</span>
              </button>
            );
          })}
        </div>
        <label className="relative block max-w-md">
          <span className="sr-only">Search emails</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or trigger" className={cn(FILTER_CONTROL, "w-full pl-9")} />
        </label>
        <MailList rows={visible} selected={key} onPick={pick} grouped={!context} />
      </section>

      {selected ? (
        <section aria-label="Edit email" className="min-w-0">
          <button type="button" onClick={back} className={cn("mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm text-text-subtle hover:text-foreground", FOCUS)}>
            <ArrowLeft aria-hidden className="size-4" /> All emails
          </button>
          <MailDetail key={selected.key} row={selected} canEdit={canEdit} onDirty={setDirty} />
        </section>
      ) : null}
    </div>
  );
}

function MailList({ rows, selected, onPick, grouped }: { rows: MailRow[]; selected: string | null; onPick: (k: string) => void; grouped: boolean }) {
  if (!rows.length) return <p className="py-6 text-sm text-text-subtle">No email matches.</p>;
  const groups = grouped ? CONTEXTS.map((c) => ({ ...c, rows: rows.filter((r) => r.context === c.key) })).filter((g) => g.rows.length) : [{ key: "x", label: "", rows }];
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.key}>
          {g.label ? <h3 className="mb-1 text-xs font-medium text-text-subtle">{g.label}</h3> : null}
          <ul className="divide-y divide-[color:var(--admin-rule)] overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel)] shadow-[var(--admin-shadow)]">
            {g.rows.map((r) => {
              const on = r.key === selected;
              return (
                <li key={r.key}>
                  <button type="button" aria-current={on ? "true" : undefined} onClick={() => onPick(r.key)} className={cn("relative block w-full px-4 py-3 text-left transition-colors", FOCUS, "focus-visible:-outline-offset-2", on ? "bg-[color:var(--admin-panel-2)]" : "hover:bg-[color:var(--admin-panel-2)]")}>
                    {on ? <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-foreground" /> : null}
                    <span className="sm:flex sm:items-baseline sm:gap-6">
                    <span className="flex items-center gap-2 text-sm font-medium text-foreground sm:w-80 sm:shrink-0">
                      <span className="min-w-0 truncate">{r.title}</span>
                      {r.edited ? <span className="shrink-0 rounded-full bg-[color:var(--admin-tile)] px-1.5 text-[11px] font-medium text-[color:var(--admin-tile-ink)]">Edited</span> : null}
                      {r.stale.length ? <span className="shrink-0 rounded-full bg-warning-soft px-1.5 text-[11px] font-medium text-foreground">Check</span> : null}
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-xs text-text-subtle sm:mt-0 sm:text-sm">{r.trigger}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function MailDetail({ row, canEdit, onDirty }: { row: MailRow; canEdit: boolean; onDirty: (d: boolean) => void }) {
  const router = useRouter();
  const uid = useId();
  const paths = useMemo(() => Object.keys(row.defaults).sort((a, b) => rank(a) - rank(b)), [row.defaults]);
  const [texts, setTexts] = useState<Record<string, string>>(row.current);
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [serverProblems, setServerProblems] = useState<FieldProblem[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const refs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const lastFocus = useRef<string | null>(null);

  const editable = paths.filter((p) => !row.locked.includes(p));
  const edit = useMemo(() => Object.fromEntries(editable.map((p) => [p, texts[p] ?? ""])), [editable, texts]);
  const problems = useMemo(() => {
    const local = overrideProblems(edit, row.defaults, row.locked, Object.keys(row.vars));
    return local.length ? local : serverProblems;
  }, [edit, row.defaults, row.locked, row.vars, serverProblems]);
  const problemOf = (p: string) => problems.find((x) => x.path === p)?.error;
  const dirty = editable.some((p) => texts[p] !== row.current[p]);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  // The live preview: the real email layout with these words and the sample's values (server-rendered, debounced).
  const request = useMemo(() => JSON.stringify({ key: row.key, fields: edit }), [row.key, edit]);
  const [preview, setPreview] = useState<{ subject: string; html: string; for: string } | null>(null);
  const previewBusy = preview?.for !== request;
  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await csrfFetch("/api/admin/mails/preview", { method: "POST", headers: { "content-type": "application/json" }, body: request, signal: ctrl.signal });
        if (res.ok) setPreview({ ...((await res.json()) as { subject: string; html: string }), for: request });
      } catch {}
    }, 250);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [request]);

  // The signature detail: the words being edited glow in the preview.
  const frame = useRef<HTMLIFrameElement>(null);
  const highlight = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    doc.querySelectorAll("[data-mail-on]").forEach((el) => {
      el.removeAttribute("data-mail-on");
      (el as HTMLElement).style.removeProperty("box-shadow");
      (el as HTMLElement).style.removeProperty("background-color");
    });
    if (!active || active === "subject" || active === "preheader") return;
    const filled = (fill(texts[active] ?? "", row.vars) ?? "").trim();
    if (!filled) return;
    let best: HTMLElement | null = null;
    for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>("h1,h2,h3,p,li,td,a,span,div"))) {
      if (!(el.textContent ?? "").includes(filled)) continue;
      if (!best || best.contains(el)) best = el;
    }
    if (!best) return;
    best.setAttribute("data-mail-on", "");
    best.style.setProperty("background-color", "rgba(255, 214, 102, 0.35)");
    best.style.setProperty("box-shadow", "0 0 0 4px rgba(255, 214, 102, 0.35)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    best.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [active, texts, row.vars]);
  useEffect(highlight, [highlight, preview]);

  const insert = (name: string) => {
    const p = lastFocus.current ?? editable[0];
    const el = p ? refs.current[p] : null;
    if (!p || !el) return;
    const token = `{{${name}}}`;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + token + el.value.slice(end);
    setTexts((t) => ({ ...t, [p]: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  async function save() {
    setBusy("save");
    setNote(null);
    try {
      const res = await csrfFetch("/api/admin/mails", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: row.key, fields: edit }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string; problems?: FieldProblem[]; edited?: string[] };
      if (!res.ok) {
        setServerProblems(body.problems ?? []);
        setNote({ tone: "err", text: body.error ?? "Could not save. Try again." });
      } else {
        setServerProblems([]);
        setNote({ tone: "ok", text: body.edited?.length ? "Saved. The next email sent uses these words." : "Saved. This email is back to its default words." });
        router.refresh();
      }
    } catch {
      setNote({ tone: "err", text: "Could not save. Check the connection and try again." });
    }
    setBusy(null);
  }

  async function reset() {
    setBusy("reset");
    setNote(null);
    try {
      const res = await csrfFetch("/api/admin/mails", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: row.key }) });
      if (!res.ok) setNote({ tone: "err", text: ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not reset. Try again." });
      else {
        setTexts(row.defaults);
        setNote({ tone: "ok", text: "Reset. The next email sent uses the default words." });
        router.refresh();
      }
    } catch {
      setNote({ tone: "err", text: "Could not reset. Check the connection and try again." });
    }
    setBusy(null);
    setConfirmReset(false);
  }

  const savedSomething = row.edited || row.stale.length > 0;
  const varNames = Object.keys(row.vars);

  return (
    <article className="min-w-0 rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel)] shadow-[var(--admin-shadow)]">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-[color:var(--admin-rule)] px-[var(--admin-pad-panel)] py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.01em] text-foreground">{row.title}</h2>
          <p className="mt-0.5 text-sm text-text-subtle">
            To {ROLES.find((r) => r.key === row.role)?.label.toLowerCase()} · {CONTEXTS.find((c) => c.key === row.context)?.label}
          </p>
          <p className="mt-1 text-sm text-foreground">
            <span className="text-text-subtle">Sent when </span>
            {row.trigger.charAt(0).toLowerCase() + row.trigger.slice(1)}
          </p>
        </div>
        {canEdit ? (
          <div className="flex shrink-0 items-center gap-2">
            {savedSomething ? (
              <button type="button" onClick={() => setConfirmReset(true)} disabled={busy !== null} className={buttonClass({ variant: "light", size: "sm" })}>
                <RotateCcw aria-hidden className="size-4" /> Reset to default
              </button>
            ) : null}
            <button type="button" onClick={save} disabled={!dirty || problems.length > 0 || busy !== null} className={buttonClass({ variant: "primary", size: "sm" })}>
              {busy === "save" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Save words
            </button>
          </div>
        ) : (
          <p className="text-sm text-text-subtle">View only: editing needs the website content permission.</p>
        )}
      </header>
      <p aria-live="polite" className={cn("px-[var(--admin-pad-panel)] text-sm empty:hidden", note ? "pt-3" : "", note?.tone === "err" ? "text-danger" : "text-success")}>
        {note?.text}
      </p>
      {row.stale.length ? (
        <p className="mx-[var(--admin-pad-panel)] mt-3 rounded-md bg-warning-soft px-3 py-2 text-sm text-foreground">
          Saved words for {row.stale.map(fieldLabel).join(", ")} no longer fit this email&apos;s default (it changed since), so the default is being sent. Write them again or reset.
        </p>
      ) : null}

      <div className="grid gap-6 p-[var(--admin-pad-panel)] xl:grid-cols-[minmax(0,1fr)_minmax(0,600px)]">
        <div className="min-w-0 space-y-4">
          {varNames.length ? (
            <div className="sticky top-2 z-10 -mx-1 rounded-md bg-[color:var(--admin-panel)]/95 px-1 py-1 backdrop-blur-sm">
              <p id={`${uid}-ph`} className="mb-1.5 text-xs text-text-subtle">
                Placeholders fill in for each email. {canEdit ? "Click one to add it where you are typing." : null}
              </p>
              <div className="flex flex-wrap gap-1.5" aria-describedby={`${uid}-ph`}>
                {varNames.map((v) => (
                  <button key={v} type="button" disabled={!canEdit} onClick={() => insert(v)} title={`For example: ${row.vars[v]}`} className={cn("inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-[color:var(--admin-rule)] px-2 text-xs transition-colors hover:border-foreground disabled:cursor-default disabled:hover:border-[color:var(--admin-rule)] touch:min-h-11", FOCUS)}>
                    <code className="font-mono text-foreground">{`{{${v}}}`}</code>
                    <span className="truncate text-text-subtle">{row.vars[v]}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {paths.map((p) => {
            const locked = row.locked.includes(p);
            const err = locked ? undefined : problemOf(p);
            const changed = !locked && texts[p] !== row.defaults[p];
            const id = `${uid}-${p}`;
            return (
              <div key={p}>
                <div className="mb-1 flex items-center justify-between gap-3">
                  <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    {fieldLabel(p)}
                    {locked ? <Lock aria-hidden className="size-3.5 text-text-subtle" /> : null}
                  </label>
                  {changed && canEdit ? (
                    <button type="button" onClick={() => setTexts((t) => ({ ...t, [p]: row.defaults[p] }))} className={cn("text-xs text-text-subtle underline-offset-4 hover:text-foreground hover:underline", FOCUS)}>
                      Use default
                    </button>
                  ) : null}
                </div>
                <textarea
                  id={id}
                  ref={(el) => {
                    refs.current[p] = el;
                  }}
                  value={locked ? row.defaults[p] : (texts[p] ?? "")}
                  readOnly={locked || !canEdit}
                  disabled={locked}
                  rows={Math.min(10, Math.max(1, Math.ceil((texts[p] ?? row.defaults[p]).length / 42)))}
                  onChange={(e) => setTexts((t) => ({ ...t, [p]: e.target.value }))}
                  onFocus={() => {
                    setActive(p);
                    if (!locked) lastFocus.current = p;
                  }}
                  onBlur={() => setActive((a) => (a === p ? null : a))}
                  aria-invalid={Boolean(err)}
                  aria-describedby={err || locked ? `${id}-hint` : undefined}
                  className={cn(AREA, changed && "border-foreground/40")}
                />
                {locked ? (
                  <p id={`${id}-hint`} className="mt-1 text-xs text-text-subtle">
                    Built from live dates or numbers, so it stays as written.
                  </p>
                ) : err ? (
                  <p id={`${id}-hint`} className="mt-1 text-xs text-danger">
                    {err}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="min-w-0 xl:sticky xl:top-4 xl:self-start">
          <div className="overflow-hidden rounded-md border border-[color:var(--admin-rule)]">
            <div className="border-b border-[color:var(--admin-rule)] bg-[color:var(--admin-panel-2)] px-4 py-3">
              <p className="flex items-center justify-between gap-2 text-xs text-text-subtle">
                <span>Preview with sample details</span>
                {previewBusy ? <Loader2 aria-label="Updating preview" className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}
              </p>
              <p className={cn("mt-1 truncate text-sm font-medium text-foreground transition-colors", active === "subject" && "rounded bg-[rgba(255,214,102,0.35)]")}>{preview?.subject ?? fill(texts.subject ?? "", row.vars)}</p>
              {row.defaults.preheader ? <p className={cn("truncate text-xs text-text-subtle", active === "preheader" && "rounded bg-[rgba(255,214,102,0.35)] text-foreground")}>{fill(texts.preheader ?? "", row.vars) ?? row.defaults.preheader}</p> : null}
            </div>
            {preview ? (
              <iframe ref={frame} title={`Preview: ${row.title}`} srcDoc={preview.html} sandbox="allow-same-origin" onLoad={highlight} className="block h-[640px] w-full bg-white" />
            ) : (
              <div className="grid h-[640px] place-items-center text-sm text-text-subtle">Loading preview…</div>
            )}
          </div>
        </div>
      </div>

      <Dialog open={confirmReset} onOpenChange={(o) => (busy ? null : setConfirmReset(o))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset “{row.title}” to default?</DialogTitle>
            <DialogDescription>Your saved words for this email are removed. The next email sent uses Findtern&apos;s default words.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" onClick={() => setConfirmReset(false)} disabled={busy !== null} className={buttonClass({ variant: "light", size: "sm" })}>
              Keep my words
            </button>
            <button type="button" onClick={reset} disabled={busy !== null} className={buttonClass({ variant: "primary", size: "sm" })}>
              {busy === "reset" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
              Reset to default
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
