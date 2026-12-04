"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Search, X } from "lucide-react";

import { AdminAvatar } from "@/components/admin/avatar";
import { useConfirm } from "@/components/app/use-confirm";
import { useToast } from "@/components/app/toast";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReturnFocus } from "@/components/ui/return-focus";
import {
  CURRENCY_SYMBOL,
  PAYROLL_API,
  PAYROLL_CURRENCIES,
  type CandidateOption,
  type EmployerOption,
  type PayrollCurrency,
  type PayrollDto,
} from "@/lib/admin/payroll/contract";
import { monthlyBreakdown, ordinal } from "@/lib/admin/payroll/schedule";
import { csrfFetch } from "@/lib/client-fetch";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type Props = { mode: "create" } | { mode: "edit"; payroll: PayrollDto };

const FIELD =
  "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm disabled:opacity-60 aria-invalid:border-danger";
const LABEL = "mb-1 block text-sm font-medium";
const ERR = "mt-1 text-xs font-medium text-danger";
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** IST "YYYY-MM" of today, for the start-month default. */
const thisMonthIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);

/** "12,50,000" or "1250000.50" to a number; null when it is not a plain amount. */
function parseAmount(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}
function parsePct(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 100 ? n : null;
}
const asText = (n: number) => String(Number.isInteger(n) ? n : Number(n.toFixed(2)));

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  return body?.error || body?.message || `${fallback} (HTTP ${res.status}).`;
}

/** Create a payroll, or edit / deactivate / reactivate one. Brings its own trigger button. */
export function PayrollFormDialog(props: Props) {
  const [open, setOpen] = useState(false);
  const focus = useReturnFocus();
  const edit = props.mode === "edit";
  return (
    <>
      {edit ? (
        <button
          type="button"
          onClick={() => { focus.remember(); setOpen(true); }}
          aria-label={`Edit payroll for ${props.payroll.candidateName}`}
          className={buttonClass({ variant: "outline", size: "sm" })}
        >
          Edit
        </button>
      ) : (
        <button type="button" onClick={() => { focus.remember(); setOpen(true); }} className={buttonClass({ variant: "primary", size: "sm" })}>
          <Plus aria-hidden className="size-4" />
          Create payroll
        </button>
      )}
      {open ? <FormDialog {...props} onClose={() => { setOpen(false); focus.restore(); }} /> : null}
    </>
  );
}

function FormDialog(props: Props & { onClose: () => void }) {
  const { onClose } = props;
  const payroll = props.mode === "edit" ? props.payroll : null;
  const router = useRouter();
  const toast = useToast();
  const uid = useId();
  const { ask, dialog } = useConfirm();

  // Employer (combobox) and candidate (email lookup): both fixed in edit mode.
  const [employer, setEmployer] = useState<EmployerOption | null>(null);
  const [employerQuery, setEmployerQuery] = useState("");
  const [options, setOptions] = useState<EmployerOption[]>([]);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [candidateEmail, setCandidateEmail] = useState("");
  const [candidate, setCandidate] = useState<CandidateOption | null>(null);
  const [lookup, setLookup] = useState<"idle" | "loading" | "none" | "error">("idle");
  const timer = useRef<number | null>(null);
  const aborter = useRef<AbortController | null>(null);
  const lookedUp = useRef("");
  const listOpenRef = useRef(false);
  listOpenRef.current = listOpen;

  // Terms.
  const [currency, setCurrency] = useState<PayrollCurrency>(payroll?.currency ?? "INR");
  const [ctc, setCtc] = useState(payroll ? asText(payroll.annualCtcMinor / 100) : "");
  const [pct, setPct] = useState(payroll ? asText(payroll.feeBps / 100) : "");
  const [timesheetDay, setTimesheetDay] = useState(payroll?.timesheetDay ?? 5);
  const [employerDay, setEmployerDay] = useState(payroll?.employerTransferDay ?? 10);
  const [payoutDay, setPayoutDay] = useState(payroll?.candidatePayoutDay ?? 15);
  const [month, setMonth] = useState(payroll ? payroll.startDate.slice(0, 7) : thisMonthIst());

  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "deactivate" | "reactivate" | null>(null);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
    aborter.current?.abort();
  }, []);

  const ctcNum = parseAmount(ctc);
  const pctNum = parsePct(pct);
  const live = ctcNum && ctcNum > 0 && pctNum != null ? monthlyBreakdown(Math.round(ctcNum * 100), Math.round(pctNum * 100)) : null;
  const money = (minor: number) => formatMoney(minor, currency, { zeroLabel: false });

  // ---- employer search ----
  function runSearch(q: string) {
    if (timer.current) window.clearTimeout(timer.current);
    aborter.current?.abort();
    if (q.trim().length < 2) {
      setOptions([]);
      setSearchState("idle");
      setListOpen(false);
      return;
    }
    setSearchState("loading");
    setListOpen(true);
    timer.current = window.setTimeout(async () => {
      const ctl = new AbortController();
      aborter.current = ctl;
      try {
        const res = await csrfFetch(`${PAYROLL_API}/search?employer=${encodeURIComponent(q.trim())}`, { signal: ctl.signal });
        if (!res.ok) throw new Error("search");
        const data = (await res.json()) as { employers?: EmployerOption[] };
        const list = data.employers ?? [];
        setOptions(list);
        setActive(0);
        setSearchState(list.length ? "idle" : "empty");
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setOptions([]);
        setSearchState("error");
      }
    }, 250);
  }
  function pickEmployer(o: EmployerOption) {
    setEmployer(o);
    setListOpen(false);
    setOptions([]);
    setErrors((e) => ({ ...e, employer: "" }));
  }
  function clearEmployer() {
    setEmployer(null);
    setEmployerQuery("");
    setOptions([]);
    setSearchState("idle");
    window.setTimeout(() => document.getElementById(`${uid}-employer`)?.focus(), 0);
  }
  function onComboKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      setListOpen(true);
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % options.length : (i - 1 + options.length) % options.length));
    } else if (e.key === "Enter") {
      if (listOpen && options[active]) { e.preventDefault(); pickEmployer(options[active]); }
      else e.preventDefault();
    }
  }

  // ---- candidate lookup ----
  async function findCandidate() {
    const email = candidateEmail.trim().toLowerCase();
    if (!email || email === lookedUp.current) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCandidate(null);
      setLookup("idle");
      return setErrors((x) => ({ ...x, candidate: "Enter a full email address." }));
    }
    lookedUp.current = email;
    setErrors((x) => ({ ...x, candidate: "" }));
    setLookup("loading");
    try {
      const res = await csrfFetch(`${PAYROLL_API}/search?candidateEmail=${encodeURIComponent(email)}`);
      if (!res.ok) throw new Error("lookup");
      const data = (await res.json()) as { candidate?: CandidateOption | null };
      if (lookedUp.current !== email) return;
      setCandidate(data.candidate ?? null);
      setLookup(data.candidate ? "idle" : "none");
    } catch {
      if (lookedUp.current !== email) return;
      lookedUp.current = "";
      setCandidate(null);
      setLookup("error");
    }
  }

  // ---- validation and submit ----
  function validate(): Record<string, string> {
    const x: Record<string, string> = {};
    if (!payroll) {
      if (!employer) x.employer = "Pick an employer from the list.";
      if (!candidate) x.candidate = "Find a candidate by email.";
    }
    if (ctcNum == null || ctcNum <= 0) x.ctc = "Enter the yearly amount, above zero.";
    else if (ctcNum > 10_000_000_000) x.ctc = "That amount is too large.";
    if (pctNum == null) x.pct = "Enter a fee between 0 and 100.";
    if (!/^\d{4}-\d{2}$/.test(month)) x.month = "Pick a start month.";
    return x;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const x = validate();
    setErrors(x);
    setFormError(null);
    const first = Object.keys(x)[0];
    if (first) return void document.getElementById(`${uid}-${first}`)?.focus();

    const terms = {
      currency,
      annualCtcMinor: Math.round((ctcNum as number) * 100),
      feeBps: Math.round((pctNum as number) * 100),
      timesheetDay,
      employerTransferDay: employerDay,
      candidatePayoutDay: payoutDay,
      startDate: `${month}-01`,
    };
    let url = PAYROLL_API;
    let method = "POST";
    let body: Record<string, unknown> = { employerId: employer?.id, candidateId: candidate?.id, ...terms };
    if (payroll) {
      const changed: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(terms)) {
        const was = k === "startDate" ? payroll.startDate.slice(0, 7) : (payroll as unknown as Record<string, unknown>)[k];
        if ((k === "startDate" ? month : v) !== was) changed[k] = v;
      }
      if (!Object.keys(changed).length) return setFormError("Nothing has changed.");
      url = `${PAYROLL_API}/${payroll.id}`;
      method = "PATCH";
      body = changed;
    }
    await send(url, method, body, "save", payroll ? `Payroll for ${payroll.candidateName} updated.` : `Payroll for ${candidate?.name} created.`);
  }

  async function send(url: string, method: string, body: Record<string, unknown>, kind: "save" | "deactivate" | "reactivate", done: string) {
    setBusy(kind);
    setFormError(null);
    try {
      const res = await csrfFetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(await readError(res, "Not saved"));
      toast.show({ title: done, tone: "success" });
      onClose();
      router.refresh();
    } catch (err) {
      setFormError(err instanceof TypeError ? "Couldn't reach the server. Nothing was saved; try again." : err instanceof Error ? err.message : "Not saved.");
      setBusy(null);
    }
  }

  async function deactivate() {
    if (!payroll) return;
    if (reason.trim().length < 3) {
      setErrors((x) => ({ ...x, reason: "Give a reason, at least 3 characters." }));
      return void document.getElementById(`${uid}-reason`)?.focus();
    }
    setErrors((x) => ({ ...x, reason: "" }));
    const ok = await ask({
      title: `Deactivate ${payroll.candidateName}'s payroll?`,
      body: `It moves to Past payroll for ${payroll.employerName}. You can reactivate it later.`,
      confirmLabel: "Deactivate",
    });
    if (ok) await send(`${PAYROLL_API}/${payroll.id}`, "PATCH", { status: "inactive", reason: reason.trim() }, "deactivate", `Payroll for ${payroll.candidateName} deactivated.`);
  }

  const inactive = payroll?.status === "inactive";
  const locked = !!payroll?.months.some((m) => m.timesheetSubmittedOn || m.employerReceivedOn || m.candidatePaidOn || m.salaryPaidMinor != null || m.invoice);
  const disabled = busy !== null;
  const err = (k: string) => (errors[k] ? <p id={`${uid}-${k}-err`} className={ERR}>{errors[k]}</p> : null);
  const invalid = (k: string) => ({ "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `${uid}-${k}-err` : undefined });

  const dayField = (key: string, label: string, value: number, set: (n: number) => void) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className={LABEL}>{label}</label>
      <select id={`${uid}-${key}`} value={value} onChange={(e) => set(Number(e.target.value))} disabled={disabled} className={cn(FIELD, "nums")}>
        {DAYS.map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
      </select>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent
        className="apple-admin max-h-[90dvh] overflow-x-hidden overflow-y-auto sm:max-w-xl"
        onEscapeKeyDown={(e) => {
          // Escape closes an open suggestion list first, the dialog only on the next press.
          if (listOpenRef.current) { e.preventDefault(); setListOpen(false); }
        }}
      >
        {dialog}
        <DialogHeader>
          <DialogTitle>{payroll ? "Edit payroll" : "Create payroll"}</DialogTitle>
          <DialogDescription>{payroll ? `${payroll.candidateName} at ${payroll.employerName}` : "One candidate placed with one employer."}</DialogDescription>
        </DialogHeader>

        {inactive && payroll ? (
          <div className="space-y-4">
            <p className="rounded-md bg-[color:var(--admin-panel-2)] p-3 text-sm">
              Deactivated{payroll.deactivatedReason ? <>: <span className="font-medium">{payroll.deactivatedReason}</span></> : "."}
            </p>
            {formError ? <p role="alert" className="text-sm font-medium text-danger">{formError}</p> : null}
            <DialogFooter className="gap-2">
              <button type="button" onClick={onClose} disabled={disabled} className={buttonClass({ variant: "outline" })}>Close</button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void send(`${PAYROLL_API}/${payroll.id}`, "PATCH", { status: "active" }, "reactivate", `Payroll for ${payroll.candidateName} is active again.`)}
                className={buttonClass({ variant: "primary" })}
              >
                {busy === "reactivate" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                Reactivate
              </button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={save} className="min-w-0 space-y-4" noValidate>
            {/* Employer */}
            <div>
              <label htmlFor={`${uid}-employer`} className={LABEL}>Employer</label>
              {payroll ? (
                <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 text-sm">
                  <span className="font-medium">{payroll.employerName}</span> <span className="text-text-subtle">· {payroll.employerEmail}</span>
                </p>
              ) : employer ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-[color:var(--admin-rule)] bg-[color:var(--admin-panel-2)] py-1.5 pl-3 pr-1.5">
                  <p className="min-w-0 truncate text-sm">
                    <span className="font-medium">{employer.companyName}</span> <span className="text-text-subtle">· {employer.email}</span>
                  </p>
                  <button
                    type="button"
                    onClick={clearEmployer}
                    disabled={disabled}
                    aria-label={`Clear ${employer.companyName}`}
                    className="grid size-8 shrink-0 place-items-center rounded-md text-ink-600 hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:size-11"
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <Search aria-hidden className="pointer-events-none absolute left-3 top-3 size-4 text-text-subtle" />
                  <input
                    id={`${uid}-employer`}
                    role="combobox"
                    aria-expanded={listOpen && options.length > 0}
                    aria-controls={`${uid}-listbox`}
                    aria-autocomplete="list"
                    aria-activedescendant={listOpen && options[active] ? `${uid}-opt-${active}` : undefined}
                    value={employerQuery}
                    onChange={(e) => { setEmployerQuery(e.target.value); runSearch(e.target.value); }}
                    onKeyDown={onComboKey}
                    onBlur={() => window.setTimeout(() => setListOpen(false), 120)}
                    onFocus={() => { if (options.length || searchState !== "idle") setListOpen(true); }}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Company name or email"
                    disabled={disabled}
                    className={cn(FIELD, "pl-9")}
                    {...invalid("employer")}
                  />
                  <div aria-live="polite" className="sr-only">
                    {searchState === "loading" ? "Searching" : options.length ? `${options.length} results` : searchState === "empty" ? "No employer found" : ""}
                  </div>
                  {listOpen ? (
                    <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-md border border-[color:var(--admin-rule)] bg-background shadow-[var(--shadow-admin-float)]">
                      {options.length ? (
                        <ul id={`${uid}-listbox`} role="listbox" aria-label="Employers">
                          {options.map((o, i) => (
                            <li
                              key={o.id}
                              id={`${uid}-opt-${i}`}
                              role="option"
                              aria-selected={i === active}
                              onMouseDown={(e) => { e.preventDefault(); pickEmployer(o); }}
                              onMouseMove={() => setActive(i)}
                              className={cn("cursor-pointer px-3 py-2 text-sm", i === active && "bg-[color:var(--admin-panel-2)]")}
                            >
                              <span className="block truncate font-medium">{o.companyName}</span>
                              <span className="block truncate text-xs text-text-subtle">{o.email}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="px-3 py-2.5 text-sm text-text-subtle">
                          {searchState === "loading" ? "Searching…" : searchState === "error" ? "Search failed. Try again." : "No employer matches."}
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
              {err("employer")}
            </div>

            {/* Candidate */}
            <div>
              <label htmlFor={`${uid}-candidate`} className={LABEL}>Candidate email</label>
              {payroll ? (
                <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 text-sm">
                  <span className="font-medium">{payroll.candidateName}</span> <span className="text-text-subtle">· {payroll.candidateEmail}</span>
                </p>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      id={`${uid}-candidate`}
                      type="email"
                      value={candidateEmail}
                      onChange={(e) => {
                        setCandidateEmail(e.target.value);
                        if (candidate || lookup !== "idle") { setCandidate(null); setLookup("idle"); lookedUp.current = ""; }
                      }}
                      onBlur={() => void findCandidate()}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void findCandidate(); } }}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="name@example.com"
                      disabled={disabled}
                      className={FIELD}
                      {...invalid("candidate")}
                    />
                    <button type="button" onClick={() => void findCandidate()} disabled={disabled || lookup === "loading" || !candidateEmail.trim()} className={cn(buttonClass({ variant: "outline" }), "h-10 shrink-0")}>
                      {lookup === "loading" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                      Find
                    </button>
                  </div>
                  <div aria-live="polite">
                    {candidate ? (
                      <div className="mt-2 flex items-center gap-3 rounded-md border border-[color:var(--admin-rule)] bg-[color:var(--admin-panel-2)] p-2.5">
                        <AdminAvatar name={candidate.name} id={candidate.id} photoUrl={candidate.photoUrl} size="md" />
                        <p className="min-w-0 text-sm">
                          <span className="block truncate font-medium">{candidate.name}</span>
                          <span className="block truncate text-xs text-text-subtle">{candidate.email}</span>
                        </p>
                      </div>
                    ) : lookup === "none" ? (
                      <p className="mt-1 text-xs text-text-subtle">No candidate with this email.</p>
                    ) : lookup === "error" ? (
                      <p className={ERR}>Couldn&apos;t look that up. Try Find again.</p>
                    ) : null}
                  </div>
                </>
              )}
              {err("candidate")}
            </div>

            {/* Pay */}
            <fieldset className="space-y-3 border-t border-[color:var(--admin-rule)] pt-4">
              <legend className="sr-only">Pay</legend>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div>
                  <label htmlFor={`${uid}-ctc`} className={LABEL}>Annual CTC</label>
                  <div className="relative">
                    <span aria-hidden className="pointer-events-none absolute left-3 top-2 text-sm text-text-subtle">{CURRENCY_SYMBOL[currency]}</span>
                    <input
                      id={`${uid}-ctc`}
                      value={ctc}
                      onChange={(e) => setCtc(e.target.value)}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      disabled={disabled}
                      className={cn(FIELD, "nums pl-8")}
                      {...invalid("ctc")}
                    />
                  </div>
                  {err("ctc")}
                </div>
                <fieldset>
                  <legend className={LABEL}>Currency</legend>
                  <div role="radiogroup" className="grid h-10 grid-cols-2 gap-1 rounded-md bg-[color:var(--admin-panel-2)] p-1">
                    {PAYROLL_CURRENCIES.map((c) => (
                      <label
                        key={c}
                        className={cn(
                          "flex cursor-pointer items-center justify-center rounded px-3 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 motion-reduce:transition-none",
                          currency === c ? "bg-background font-medium shadow-xs" : "text-text-subtle hover:text-foreground",
                        )}
                      >
                        <input type="radio" name={`${uid}-currency`} value={c} checked={currency === c} onChange={() => setCurrency(c)} disabled={disabled || locked} className="sr-only" />
                        {c} {CURRENCY_SYMBOL[c]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-start">
                <div>
                  <label htmlFor={`${uid}-pct`} className={LABEL}>Consulting fee (%)</label>
                  <input
                    id={`${uid}-pct`}
                    value={pct}
                    onChange={(e) => setPct(e.target.value)}
                    type="number"
                    min={0}
                    max={100}
                    step={0.01}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    disabled={disabled}
                    className={cn(FIELD, "nums")}
                    {...invalid("pct")}
                  />
                  {err("pct")}
                </div>
                <dl aria-live="polite" className="nums grid grid-cols-3 gap-x-3 rounded-md bg-[color:var(--admin-panel-2)] px-3 py-2 sm:mt-6">
                  {[["Salary", live?.salaryMinor], ["Fee", live?.feeMinor], ["Total", live?.totalMinor]].map(([k, v]) => (
                    <div key={k as string} className="min-w-0">
                      <dt className="text-xs text-text-subtle">{k}</dt>
                      <dd className={cn("truncate text-sm", k === "Total" ? "font-semibold" : "text-ink-800")}>{typeof v === "number" ? money(v) : <span className="text-text-subtle">—</span>}</dd>
                    </div>
                  ))}
                  <p className="col-span-3 mt-1 text-xs text-text-subtle">Per month</p>
                </dl>
              </div>
            </fieldset>

            {/* Schedule */}
            <fieldset className="space-y-2 border-t border-[color:var(--admin-rule)] pt-4">
              <legend className="sr-only">Schedule</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {dayField("tsd", "Timesheet due", timesheetDay, setTimesheetDay)}
                {dayField("emd", "Employer transfers", employerDay, setEmployerDay)}
                {dayField("cpd", "Candidate paid", payoutDay, setPayoutDay)}
              </div>
              <p className="text-xs text-text-subtle">Day of every month. Days past 28 use the last day of shorter months.</p>
              <div className="sm:max-w-[12rem]">
                <label htmlFor={`${uid}-month`} className={cn(LABEL, "pt-2")}>Start month</label>
                <input id={`${uid}-month`} type="month" value={month} onChange={(e) => setMonth(e.target.value)} disabled={disabled || locked} className={cn(FIELD, "nums")} {...invalid("month")} />
                {err("month")}
              </div>
              {locked ? <p className="text-xs text-text-subtle">Locked once months are recorded</p> : null}
            </fieldset>

            <p role="alert" className={formError ? "text-sm font-medium text-danger" : "sr-only"}>{formError}</p>
            <DialogFooter className="gap-2">
              <button type="button" onClick={onClose} disabled={disabled} className={buttonClass({ variant: "outline" })}>Cancel</button>
              <button type="submit" disabled={disabled} className={buttonClass({ variant: "primary" })}>
                {busy === "save" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                {payroll ? "Save changes" : "Create payroll"}
              </button>
            </DialogFooter>

            {payroll ? (
              <section aria-labelledby={`${uid}-deact`} className="space-y-2 border-t border-[color:var(--admin-rule)] pt-4">
                <h3 id={`${uid}-deact`} className="text-sm font-semibold">Deactivate payroll</h3>
                <p className="text-xs text-text-subtle">Moves it to Past. No new months are tracked.</p>
                <label htmlFor={`${uid}-reason`} className="sr-only">Reason for deactivating</label>
                <textarea
                  id={`${uid}-reason`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  rows={2}
                  placeholder="Reason"
                  disabled={disabled}
                  className={cn(FIELD, "h-auto min-h-16 py-2")}
                  {...invalid("reason")}
                />
                {err("reason")}
                <button
                  type="button"
                  onClick={() => void deactivate()}
                  disabled={disabled}
                  className={cn(buttonClass({ variant: "outline", size: "sm" }), "border-danger/40 text-danger hover:border-danger hover:bg-danger-soft")}
                >
                  {busy === "deactivate" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
                  Deactivate payroll
                </button>
              </section>
            ) : null}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
