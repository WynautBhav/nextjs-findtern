"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ChevronDown, Download, Eye, Loader2, Mail, Send, X } from "lucide-react";

import { DateInput } from "@/components/admin/date-input";
import { PILL, PILL_QUIET, PILL_TONAL } from "@/components/admin/invoice-actions";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  PAYROLL_API,
  type LegStatus,
  type PayrollDto,
  type PayrollInvoicePreview,
  type PayrollMonthDto,
  type SlaStatus,
} from "@/lib/admin/payroll/contract";
import { csrfFetch } from "@/lib/client-fetch";
import { formatDate, formatDayLabel, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The invoice PDF of an employer_payments manual invoice: the finance document route (kind "manual", party "employer"). */
const invoiceHref = (paymentId: string) => `/api/admin/finance/document?kind=manual&id=${encodeURIComponent(paymentId)}&party=employer`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-01" -> "Dec 2026" (no timezone maths: the month is a calendar label). */
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`;

const SLA: Record<SlaStatus, { label: string; tone: StatusTone }> = {
  early: { label: "Early", tone: "success" },
  on_time: { label: "On time", tone: "success" },
  delayed: { label: "Delayed", tone: "warning" },
  missed: { label: "Missed", tone: "danger" },
  pending: { label: "Pending", tone: "neutral" },
};
const LEG: Record<LegStatus, { label: string; tone: StatusTone }> = {
  paid: { label: "Paid", tone: "success" },
  pending: { label: "Pending", tone: "neutral" },
  overdue: { label: "Overdue", tone: "danger" },
};

const FIELD =
  "h-9 w-full rounded-[var(--radius-admin-control)] border border-ink-200 bg-[color:var(--admin-panel)] px-2.5 text-base text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-60 sm:text-sm touch:min-h-11";
const LABEL = "text-xs font-medium text-muted-foreground";
const DASH = <span className="text-muted-foreground">-</span>;

type CallResult = { ok: boolean; status: number; data: Record<string, unknown> };

/** One admin write: CSRF header, JSON in and out. A network failure comes back as a plain error, never a throw. */
async function call(url: string, method: "GET" | "POST" | "PATCH", body?: Record<string, unknown>): Promise<CallResult> {
  try {
    const res = await csrfFetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "The request failed. Check the connection and try again." } };
  }
}

const errorOf = (r: CallResult, fallback: string) => (typeof r.data.error === "string" && r.data.error ? r.data.error : `${fallback} (HTTP ${r.status})`);

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-[var(--radius-admin-control)] bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
      {children}
    </p>
  );
}

/* ── the drawer ─────────────────────────────────────────────────────────────────────────────────────────────── */

export function PayrollMonthsDrawer({ payroll, canWrite, today }: { payroll: PayrollDto; canWrite: boolean; today: string }) {
  const currentMonth = `${today.slice(0, 7)}-01`;
  const [open, setOpen] = useState<Set<string>>(() => new Set([payroll.months.find((m) => m.month === currentMonth)?.month ?? payroll.months[0]?.month ?? ""]));
  // The sheet is portalled out of the admin shell, so it carries the shell's theme scope itself.
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const toggle = (month: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(month)) next.add(month);
      return next;
    });

  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          type="button"
          className={cn(PILL_TONAL, "shrink-0 whitespace-nowrap")}
          ref={(el) => {
            const t = el?.closest("[data-admin-theme]")?.getAttribute("data-admin-theme");
            if (t === "dark" || t === "light") setTheme((cur) => (cur === t ? cur : t));
          }}
        >
          <CalendarClock className="size-3.5 shrink-0" aria-hidden />
          Months &amp; invoices
        </button>
      </SheetTrigger>
      <SheetContent
        data-console="admin"
        data-admin-theme={theme}
        className={cn(
          "apple-admin w-full gap-0 bg-[color:var(--admin-frame)] p-0 sm:max-w-[34rem]",
          "motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none motion-reduce:transition-none",
          theme === "dark" && "dark",
        )}
        style={{ colorScheme: theme }}
      >
        <SheetHeader className="gap-1 border-b border-border p-4 pr-14">
          <SheetTitle className="text-base leading-6 break-words">
            {payroll.candidateName} at {payroll.employerName}
          </SheetTitle>
          <SheetDescription className="tabular-nums">
            {formatMoney(payroll.breakdown.totalMinor, payroll.currency, { zeroLabel: false, decimals: 2 })} a month, {payroll.months.length}{" "}
            {payroll.months.length === 1 ? "month" : "months"}
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
          {payroll.months.length === 0 ? (
            <p className="rounded-[var(--radius-admin-panel)] border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">No months yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {payroll.months.map((m) => (
                <MonthCard key={m.month} payroll={payroll} m={m} canWrite={canWrite} today={today} isCurrent={m.month === currentMonth} expanded={open.has(m.month)} onToggle={() => toggle(m.month)} />
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ── one month ──────────────────────────────────────────────────────────────────────────────────────────────── */

function MonthCard({
  payroll,
  m,
  canWrite,
  today,
  isCurrent,
  expanded,
  onToggle,
}: {
  payroll: PayrollDto;
  m: PayrollMonthDto;
  canWrite: boolean;
  today: string;
  isCurrent: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const bodyId = useId();
  const sla = SLA[m.sla];
  const employer = LEG[m.employerStatus];
  const candidate = LEG[m.candidateStatus];
  const dot = (tone: StatusTone) => ({ success: "bg-success", warning: "bg-warning", danger: "bg-danger", info: "bg-info", neutral: "bg-ink-400" })[tone];
  const summary = `Timesheet ${sla.label.toLowerCase()}, employer ${employer.label.toLowerCase()}, candidate ${candidate.label.toLowerCase()}`;

  return (
    <li className="rounded-[var(--radius-admin-panel)] border border-border bg-[color:var(--admin-panel)]">
      <h3 className="m-0">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={bodyId}
          className="flex min-h-12 w-full items-center gap-3 rounded-[var(--radius-admin-panel)] px-3 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground tabular-nums">
              {monthLabel(m.month)} <span className="font-normal text-muted-foreground">· Month {m.index}</span>
              {isCurrent ? <span className="ml-2 rounded-full bg-[color:var(--admin-panel-2)] px-2 py-0.5 text-xs font-medium text-foreground">Current</span> : null}
            </span>
          </span>
          {/* The month at a glance: timesheet, employer, candidate. The words are in the sr-only line; the colour is never alone. */}
          <span className="flex shrink-0 items-center gap-1" aria-hidden>
            {[sla.tone, employer.tone, candidate.tone].map((tone, i) => (
              <span key={i} className={cn("size-2 rounded-full", dot(tone))} />
            ))}
          </span>
          <span className="sr-only">{summary}</span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden />
        </button>
      </h3>

      {expanded ? (
        <div id={bodyId} className="border-t border-border px-3 pb-3">
          <dl className="m-0 divide-y divide-border">
            <Leg title="Timesheet" due={m.timesheetDue} doneLabel="Submitted" doneOn={m.timesheetSubmittedOn} badge={sla} />
            <Leg title="Employer to us" due={m.employerDue} doneLabel="Received" doneOn={m.employerReceivedOn} badge={employer} />
            <Leg
              title="Us to candidate"
              due={m.candidateDue}
              doneLabel="Paid"
              doneOn={m.candidatePaidOn}
              badge={candidate}
              amount={m.salaryPaidMinor != null ? { text: formatMoney(m.salaryPaidMinor, payroll.currency, { zeroLabel: false, decimals: 2 }), paid: true } : { text: formatMoney(payroll.breakdown.salaryMinor, payroll.currency, { zeroLabel: false, decimals: 2 }), paid: false }}
            />
          </dl>
          {canWrite ? <RecordActuals payroll={payroll} m={m} today={today} /> : null}
          <InvoiceBlock payroll={payroll} m={m} canWrite={canWrite} />
        </div>
      ) : null}
    </li>
  );
}

function Leg({
  title,
  due,
  doneLabel,
  doneOn,
  badge,
  amount,
}: {
  title: string;
  due: string;
  doneLabel: string;
  doneOn: string | null;
  badge: { label: string; tone: StatusTone };
  amount?: { text: string; paid: boolean };
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <dt className={LABEL}>{title}</dt>
        <dd className="m-0 mt-0.5 text-sm text-foreground tabular-nums">
          <span className="whitespace-nowrap">Due {formatDate(due)}</span>
          <span className="text-muted-foreground"> · </span>
          <span className="whitespace-nowrap">
            {doneLabel} {doneOn ? formatDate(doneOn) : DASH}
          </span>
        </dd>
        {amount ? (
          <dd className="m-0 mt-0.5 text-sm text-foreground tabular-nums">
            {amount.text}
            {amount.paid ? null : <span className="text-muted-foreground"> expected</span>}
          </dd>
        ) : null}
      </div>
      <StatusBadge tone={badge.tone} label={badge.label} />
    </div>
  );
}

/* ── record actuals ─────────────────────────────────────────────────────────────────────────────────────────── */

type Draft = { timesheetSubmittedOn: string; employerReceivedOn: string; candidatePaidOn: string; salary: string };

const draftOf = (m: PayrollMonthDto): Draft => ({
  timesheetSubmittedOn: m.timesheetSubmittedOn ?? "",
  employerReceivedOn: m.employerReceivedOn ?? "",
  candidatePaidOn: m.candidatePaidOn ?? "",
  salary: m.salaryPaidMinor != null ? String(m.salaryPaidMinor / 100) : "",
});

function RecordActuals({ payroll, m, today }: { payroll: PayrollDto; m: PayrollMonthDto; today: string }) {
  // The form restarts from the server's values after every refresh; "Saved" lives here, outside that restart.
  const [saved, setSaved] = useState(false);
  const stamp = [m.timesheetSubmittedOn, m.employerReceivedOn, m.candidatePaidOn, m.salaryPaidMinor].join("|");
  return <RecordForm key={stamp} payroll={payroll} m={m} today={today} saved={saved} onSaved={() => setSaved(true)} onEdit={() => setSaved(false)} />;
}

function RecordForm({ payroll, m, today, saved, onSaved, onEdit }: { payroll: PayrollDto; m: PayrollMonthDto; today: string; saved: boolean; onSaved: () => void; onEdit: () => void }) {
  const router = useRouter();
  const id = useId();
  const initial = draftOf(m);
  const [draft, setDraft] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Draft, v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setError(null);
    onEdit();
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, string | number | null> = {};
    for (const k of ["timesheetSubmittedOn", "employerReceivedOn", "candidatePaidOn"] as const) {
      if (draft[k] !== initial[k]) body[k] = draft[k] || null;
    }
    if (draft.salary !== initial.salary) {
      const text = draft.salary.trim();
      if (text === "") body.salaryPaidMinor = null;
      else {
        const major = Number(text);
        if (!Number.isFinite(major) || major < 0) return setError("Enter the salary as a number, like 85000.50.");
        body.salaryPaidMinor = Math.round(major * 100);
      }
    }
    if (Object.keys(body).length === 0) return;
    setBusy(true);
    setError(null);
    const res = await call(`${PAYROLL_API}/${encodeURIComponent(payroll.id)}/months/${m.month}`, "PATCH", body);
    setBusy(false);
    if (!res.ok) return setError(errorOf(res, "Not saved"));
    onSaved();
    router.refresh();
  }

  const changed = (Object.keys(draft) as (keyof Draft)[]).some((k) => draft[k] !== initial[k]);
  const dates: { key: "timesheetSubmittedOn" | "employerReceivedOn" | "candidatePaidOn"; label: string }[] = [
    { key: "timesheetSubmittedOn", label: "Timesheet submitted" },
    { key: "employerReceivedOn", label: "Employer paid us" },
    { key: "candidatePaidOn", label: "Candidate paid" },
  ];

  return (
    <form onSubmit={save} className="mt-1 border-t border-border pt-3" aria-label={`Record actuals for ${monthLabel(m.month)}`}>
      <p className="mb-2 text-xs font-semibold text-foreground">Record actuals</p>
      <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 min-[420px]:grid-cols-2">
        {dates.map(({ key, label }) => (
          <div key={key} className="min-w-0">
            <label htmlFor={`${id}-${key}`} className={LABEL}>
              {label}
            </label>
            <div className="mt-1 flex items-center gap-1">
              <DateInput id={`${id}-${key}`} value={draft[key]} max={today} onChange={(e) => set(key, e.target.value)} className={FIELD} />
              {draft[key] ? (
                <button type="button" onClick={() => set(key, "")} aria-label={`Clear ${label.toLowerCase()}`} className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-[color:var(--admin-panel-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring touch:size-11">
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>
          </div>
        ))}
        <div className="min-w-0">
          <label htmlFor={`${id}-salary`} className={LABEL}>
            Salary paid ({payroll.currency})
          </label>
          <input id={`${id}-salary`} inputMode="decimal" autoComplete="off" value={draft.salary} onChange={(e) => set("salary", e.target.value)} placeholder={String(payroll.breakdown.salaryMinor / 100)} className={cn(FIELD, "mt-1 text-right")} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy || !changed} className={cn(PILL_TONAL, "border border-ink-200")}>
          {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          Save
        </button>
        <span role="status" className="text-xs font-medium text-success">
          {saved && !changed ? "Saved" : ""}
        </span>
      </div>
      {error ? (
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

/* ── invoice ────────────────────────────────────────────────────────────────────────────────────────────────── */

type Pending = "create" | "nudge" | null;

function InvoiceBlock({ payroll, m, canWrite }: { payroll: PayrollDto; m: PayrollMonthDto; canWrite: boolean }) {
  const router = useRouter();
  const base = `${PAYROLL_API}/${encodeURIComponent(payroll.id)}/months/${m.month}`;
  const [preview, setPreview] = useState<PayrollInvoicePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // A voided invoice no longer counts: a new one can be issued for the month.
  const voided = m.invoice?.status === "void" ? m.invoice : null;
  const invoice = voided ? null : m.invoice;

  useEffect(() => {
    if (preview) previewBox.current?.focus();
  }, [preview]);
  useEffect(() => {
    if (confirm) confirmBtn.current?.focus();
  }, [confirm]);

  function cancelConfirm() {
    setConfirm(null);
    trigger.current?.focus();
  }

  async function loadPreview() {
    setLoading(true);
    setError(null);
    setNote(null);
    const res = await call(`${base}/invoice`, "GET");
    setLoading(false);
    if (!res.ok) return setError(errorOf(res, "Preview failed"));
    setPreview(res.data as unknown as PayrollInvoicePreview);
  }

  async function createInvoice() {
    setBusy(true);
    setError(null);
    const res = await call(`${base}/invoice`, "POST");
    setBusy(false);
    setConfirm(null);
    if (!res.ok) return setError(errorOf(res, "Invoice not created"));
    const number = typeof res.data.number === "string" ? res.data.number : "";
    if (res.data.emailed === false) {
      const why = typeof res.data.message === "string" ? res.data.message : typeof res.data.error === "string" ? res.data.error : "";
      setNote(`Invoice ${number} was created but the email to ${payroll.employerEmail} failed.${why ? ` ${why}` : ""} Download it and send it by hand.`);
    } else {
      setNote(`Invoice ${number} sent to ${payroll.employerEmail}.`);
    }
    setPreview(null);
    router.refresh();
  }

  async function sendNudge() {
    setBusy(true);
    setError(null);
    const res = await call(`${base}/nudge`, "POST");
    setBusy(false);
    setConfirm(null);
    // A 429 carries the server's own wait message; it is shown as it came.
    if (!res.ok) return setError(errorOf(res, "Reminder not sent"));
    setNote(res.data.emailed === false ? `The reminder email to ${payroll.employerEmail} failed.` : `Reminder sent to ${payroll.employerEmail}.`);
    router.refresh();
  }

  const settled = invoice?.status === "paid";
  const money = (minor: number) => formatMoney(minor, payroll.currency, { zeroLabel: false, decimals: 2 });

  return (
    <section className="mt-1 border-t border-border pt-3" aria-label={`Invoice for ${monthLabel(m.month)}`}>
      <p className="mb-2 text-xs font-semibold text-foreground">Invoice</p>

      {voided ? (
        <p className="m-0 mb-2 text-xs text-muted-foreground tabular-nums">
          Invoice {voided.number ?? "without a number"} was voided.
        </p>
      ) : null}

      {invoice ? (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="m-0 text-sm text-foreground tabular-nums">
              <span className="font-medium">{invoice.number ?? "No number"}</span> <span className="text-muted-foreground">· {money(invoice.totalMinor)}</span>
            </p>
            <StatusBadge value={invoice.status} />
          </div>
          <p className="m-0 text-xs text-muted-foreground tabular-nums">
            Issued {formatDate(invoice.issuedAt)} · due {formatDate(invoice.dueOn)}
          </p>
          <p className="m-0 text-xs text-muted-foreground tabular-nums">
            {m.lastFollowUpAt ? (
              <>
                Last follow-up {formatDayLabel(m.lastFollowUpAt) === formatDate(m.lastFollowUpAt) ? formatDate(m.lastFollowUpAt) : `${formatDayLabel(m.lastFollowUpAt)} (${formatDate(m.lastFollowUpAt)})`}
                {m.nudgeCount > 1 ? `, ${m.nudgeCount} reminders` : ""}
              </>
            ) : (
              "No follow-up yet"
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <a href={invoiceHref(invoice.paymentId)} target="_blank" rel="noopener noreferrer" className={PILL_TONAL}>
              <Download className="size-3.5" aria-hidden />
              Download invoice<span className="sr-only"> (opens in a new tab)</span>
            </a>
            {canWrite && !settled ? (
              <button ref={trigger} type="button" onClick={() => setConfirm("nudge")} disabled={busy || confirm === "nudge"} className={PILL_QUIET}>
                <Send className="size-3.5" aria-hidden />
                Send nudge
              </button>
            ) : null}
          </div>
          {confirm === "nudge" ? (
            <ConfirmRow text={`Email a payment reminder to ${payroll.employerEmail}?`} action="Send reminder" busy={busy} onConfirm={sendNudge} onCancel={cancelConfirm} confirmRef={confirmBtn} />
          ) : null}
        </div>
      ) : canWrite ? (
        <div className="flex flex-col gap-2.5">
          {!preview ? (
            <div>
              <button ref={trigger} type="button" onClick={loadPreview} disabled={loading} className={PILL_TONAL}>
                {loading ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
                {loading ? "Loading preview" : "Preview invoice"}
              </button>
            </div>
          ) : (
            <>
              <InvoicePaper preview={preview} boxRef={previewBox} />
              <div className="flex flex-wrap items-center gap-1.5">
                <button ref={trigger} type="button" onClick={() => setConfirm("create")} disabled={busy || confirm === "create"} className={PILL_TONAL}>
                  <Mail className="size-3.5" aria-hidden />
                  Create &amp; email invoice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreview(null);
                    setConfirm(null);
                  }}
                  className={PILL_QUIET}
                >
                  Close preview
                </button>
              </div>
              {confirm === "create" ? (
                <ConfirmRow text={`Create the invoice and email it to ${preview.employer.email}?`} action="Create & email" busy={busy} onConfirm={createInvoice} onCancel={cancelConfirm} confirmRef={confirmBtn} />
              ) : null}
            </>
          )}
        </div>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">No invoice.</p>
      )}

      <div role="status" className="mt-2 text-xs font-medium text-success empty:hidden">
        {note}
      </div>
      {error ? (
        <div className="mt-2">
          <Alert>{error}</Alert>
        </div>
      ) : null}
    </section>
  );
}

function ConfirmRow({
  text,
  action,
  busy,
  onConfirm,
  onCancel,
  confirmRef,
}: {
  text: string;
  action: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  confirmRef: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div
      role="group"
      aria-label="Confirm"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          // Close the confirm, not the whole sheet.
          e.stopPropagation();
          onCancel();
        }
      }}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-admin-control)] bg-[color:var(--admin-panel-2)] px-3 py-2"
    >
      <p className="m-0 min-w-0 flex-1 basis-48 text-sm text-foreground break-words">{text}</p>
      <div className="flex gap-1.5">
        <button ref={confirmRef} type="button" onClick={onConfirm} disabled={busy} className={cn(PILL, "border border-ink-200 bg-[color:var(--admin-panel)]")}>
          {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          {action}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={PILL_QUIET}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The invoice as the employer will get it: a paper sheet (fixed light colours, it is a document), nothing saved yet. */
function InvoicePaper({ preview, boxRef }: { preview: PayrollInvoicePreview; boxRef: React.RefObject<HTMLDivElement | null> }) {
  const money = (minor: number) => formatMoney(minor, preview.currency, { zeroLabel: false, decimals: 2 });
  const { employer } = preview;
  return (
    <div
      ref={boxRef}
      tabIndex={-1}
      role="region"
      aria-label={`Invoice preview for ${monthLabel(preview.month)}`}
      className="rounded-[var(--radius-admin-control)] border border-neutral-300 bg-white p-4 text-neutral-900 outline-none focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="m-0 text-sm font-semibold break-words">{preview.sellerName}</p>
        <p className="m-0 shrink-0 text-xs text-neutral-600">Preview, not sent</p>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <div className="min-w-0 text-sm">
          <p className="m-0 text-xs font-medium text-neutral-600">Bill to</p>
          <p className="m-0 mt-0.5 font-medium break-words">{employer.companyName}</p>
          <p className="m-0 break-all text-neutral-700">{employer.email}</p>
          {employer.address ? <p className="m-0 break-words text-neutral-700">{employer.address}</p> : null}
          {employer.gstin ? <p className="m-0 text-neutral-700 tabular-nums">GSTIN {employer.gstin}</p> : null}
        </div>
        <div className="min-w-0 text-sm">
          <p className="m-0 text-xs font-medium text-neutral-600">Candidate</p>
          <p className="m-0 mt-0.5 font-medium break-words">{preview.candidate.name}</p>
          <p className="m-0 break-all text-neutral-700">{preview.candidate.email}</p>
        </div>
      </div>

      <dl className="m-0 mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm tabular-nums">
        {[
          ["Billing month", monthLabel(preview.month)],
          ["Period", `${formatDate(preview.period.start)} to ${formatDate(preview.period.end)}`],
          ["Issue date", formatDate(preview.issueOn)],
          ["Due date", formatDate(preview.dueOn)],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs font-medium text-neutral-600">{k}</dt>
            <dd className="m-0">{v}</dd>
          </div>
        ))}
      </dl>

      <table className="mt-4 w-full border-collapse text-sm">
        <caption className="sr-only">Invoice lines</caption>
        <thead>
          <tr className="border-b border-neutral-300 text-left text-xs font-medium text-neutral-600">
            <th scope="col" className="py-1.5 pr-3 font-medium">
              Item
            </th>
            <th scope="col" className="py-1.5 text-right font-medium">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {preview.lines.map((l) => (
            <tr key={l.label} className="border-b border-neutral-200 align-top">
              <td className="py-2 pr-3">
                {l.label}
                {l.detail ? <span className="block text-xs text-neutral-600">{l.detail}</span> : null}
              </td>
              <td className="py-2 text-right tabular-nums">{money(l.amountMinor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="pt-2 pr-3 text-left font-semibold">
              Total
            </th>
            <td className="pt-2 text-right font-semibold tabular-nums">{money(preview.breakdown.totalMinor)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
