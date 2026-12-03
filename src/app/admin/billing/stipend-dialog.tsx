"use client";

import { useEffect, useId, useState } from "react";
import { Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ManualStipend } from "@/lib/admin/billing/types";
import { csrfFetch } from "@/lib/client-fetch";
import { formatMoney } from "@/lib/format";
import { DateInput } from "@/components/admin/date-input";

type Candidate = { id: string; name: string; email: string };
type Kind = "stipend" | "completion_bonus" | "payroll";
const KIND_LABEL: Record<Kind, string> = { stipend: "Stipend", completion_bonus: "Completion bonus", payroll: "Payroll salary" };
/** Opens the form for one candidate and kind (and offer) with those fields locked: "Record salary paid" on a payroll row. */
export type StipendPreset = { candidate: Candidate; kind: Kind; proposalId: string };

const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm touch:h-11 disabled:opacity-60";
/** Now in India time: the date (`YYYY-MM-DD`) and time (`HH:mm`) the form and the API use. */
const nowIst = () => {
  const iso = new Date(Date.now() + 330 * 60_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};
type Internship = { id: string; label: string };

/** "12,500.50" → 1250050 minor units; null when it is not a plain amount with at most two decimals. */
function toMinor(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const minor = Math.round(Number(t) * 100);
  return minor > 0 ? minor : null;
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-text-subtle">{hint}</p> : null}
    </div>
  );
}

/**
 * Log (or correct) a stipend paid outside the app. The server validates everything again; this form only helps. A saved
 * entry is an ordinary paid payout, so it shows on the candidate's own Stipend page straight away.
 */
export function StipendDialog({
  edit,
  onClose,
  onSaved,
  kinds = ["stipend", "completion_bonus"],
  preset,
}: {
  edit: ManualStipend | null;
  onClose: () => void;
  onSaved: (message: string) => void;
  /** The kinds the Kind select offers (a completion bonus keeps its own flow on the Intern payments tab). */
  kinds?: readonly Kind[];
  preset?: StipendPreset;
}) {
  const uid = useId();
  const [candidate, setCandidate] = useState<Candidate | null>(preset?.candidate ?? null);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Candidate[]>([]);
  const [amount, setAmount] = useState(edit ? (edit.amountMinor / 100).toString() : "");
  // Candidate money is rupees only: a new entry is always INR (the API refuses anything else); only an old row keeps its own.
  const [currency, setCurrency] = useState<"INR" | "USD">(edit?.currency ?? "INR");
  const [reference, setReference] = useState(edit?.referenceId ?? "");
  const [paymentId, setPaymentId] = useState(edit?.paymentId ?? "");
  const [paidOn, setPaidOn] = useState(edit?.paidOn || nowIst().date);
  const [paidTime, setPaidTime] = useState(edit?.paidTime || nowIst().time);
  const [kind, setKind] = useState<Kind>(preset?.kind ?? kinds[0]);
  const [internships, setInternships] = useState<Internship[]>([]);
  const [proposalId, setProposalId] = useState(preset?.proposalId ?? "");
  // A bonus belongs to one hired internship, a payroll salary to one hired payroll full-time offer.
  const offerQuery = kind === "completion_bonus" ? "internshipsFor" : kind === "payroll" ? "payrollOffersFor" : null;
  const [notes, setNotes] = useState(edit?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Candidate search by name, email or ID, after a pause in typing.
  useEffect(() => {
    if (edit || candidate || search.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      csrfFetch(`/api/admin/billing/candidates?q=${encodeURIComponent(search.trim())}`)
        .then((res) => res.json())
        .then((b: { candidates?: Candidate[] }) => live && setFound(b.candidates ?? []))
        .catch(() => live && setFound([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [search, candidate, edit]);

  // List the picked candidate's offers this kind can be paid against (a bonus: hired internships without one yet).
  useEffect(() => {
    if (edit || !candidate || !offerQuery) return;
    let live = true;
    csrfFetch(`/api/admin/billing/candidates?${offerQuery}=${encodeURIComponent(candidate.id)}`)
      .then((res) => res.json())
      .then((b: { internships?: Internship[] }) => {
        if (!live) return;
        const list = b.internships ?? [];
        setInternships(list);
        setProposalId((now) => (list.some((i) => i.id === now) ? now : list.length === 1 ? list[0].id : ""));
      })
      .catch(() => live && setInternships([]));
    return () => {
      live = false;
    };
  }, [candidate, offerQuery, edit]);

  // Results of an older search are not shown once the box is cleared or a candidate is picked.
  const shown = edit || candidate || search.trim().length < 2 ? [] : found;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!edit && !candidate) return setError("Pick a candidate");
    const needsOffer = !edit && offerQuery !== null;
    if (needsOffer && !proposalId) return setError(kind === "payroll" ? "Pick the full-time offer this salary is for" : "Pick the internship this bonus is for");
    const amountMinor = toMinor(amount);
    if (amountMinor === null) return setError("Enter the amount as a number, for example 12500 or 12500.50");
    setBusy(true);
    try {
      if (`${paidOn}T${paidTime}` > `${nowIst().date}T${nowIst().time}`) return setError("The payment time cannot be in the future");
      const body = { amountMinor, currency, referenceId: reference.trim(), paymentId: paymentId.trim(), paidOn, paidTime, notes: notes.trim() };
      const res = edit
        ? await csrfFetch(`/api/admin/billing/stipends/${encodeURIComponent(edit.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        : await csrfFetch("/api/admin/billing/stipends", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, internId: candidate?.id, kind, ...(needsOffer ? { proposalId } : {}) }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return setError(out.error ?? "It could not be saved. Try again.");
      const shown = formatMoney(amountMinor, currency, { zeroLabel: false });
      onSaved(edit ? `Updated: ${shown} reference ${reference.trim()}. The candidate's Stipend page shows the change.` : `Logged ${shown} ${KIND_LABEL[kind].toLowerCase()} for ${candidate?.name}.${kind === "payroll" ? "" : " It is on their Stipend page now."}`);
    } catch {
      setError("It could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{edit ? "Edit a logged payment" : kinds.includes("payroll") ? "Enter a new payment" : "Log a stipend payment"}</DialogTitle>
          <DialogDescription>{kinds.includes("payroll") ? "A transfer made outside the app, recorded as paid." : "A transfer made outside the app. The candidate sees it under their Stipend page."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {edit ? null : (
            <Field id={`${uid}-who`} label="Candidate" hint="Search by name, email or candidate ID.">
              {candidate ? (
                <div className="flex items-center justify-between gap-3 rounded-md border border-ink-300 px-3 py-2">
                  <span className="min-w-0 text-sm">
                    <span className="block truncate font-medium">{candidate.name}</span>
                    <span className="block truncate text-xs text-text-subtle">{candidate.email}</span>
                  </span>
                  {preset ? null : (
                    <button type="button" onClick={() => setCandidate(null)} className={buttonClass({ variant: "outline", size: "sm" })}>
                      Change
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <input id={`${uid}-who`} type="search" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} className={FIELD} />
                  {shown.length ? (
                    <ul className="max-h-44 divide-y divide-ink-100 overflow-y-auto rounded-md border border-ink-200">
                      {shown.map((c) => (
                        <li key={c.id}>
                          <button type="button" onClick={() => setCandidate(c)} className="block w-full px-3 py-2 text-left hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring touch:min-h-11">
                            <span className="block text-sm font-medium">{c.name}</span>
                            <span className="block break-all text-xs text-text-subtle">{c.email} · {c.id}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : search.trim().length >= 2 ? (
                    <p className="text-xs text-text-subtle">No candidate found yet.</p>
                  ) : null}
                </>
              )}
            </Field>
          )}
          {edit ? null : (
            <Field id={`${uid}-kind`} label={kinds.includes("payroll") ? "Type" : "Kind"}>
              <select id={`${uid}-kind`} value={kind} disabled={Boolean(preset)} onChange={(e) => { setKind(e.target.value as Kind); setProposalId(""); setInternships([]); }} className={FIELD}>
                {kinds.map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]}</option>
                ))}
              </select>
            </Field>
          )}
          {!edit && offerQuery ? (
            <Field
              id={`${uid}-prop`}
              label={kind === "payroll" ? "Offer" : "Internship"}
              hint={
                candidate
                  ? internships.length
                    ? undefined
                    : kind === "payroll"
                      ? "This candidate has no hired payroll full-time offer."
                      : "This candidate has no hired internship without a bonus. Mark an existing pending bonus paid on the Payouts page instead."
                  : "Pick a candidate first."
              }
            >
              <select id={`${uid}-prop`} value={proposalId} onChange={(e) => setProposalId(e.target.value)} disabled={!candidate || !internships.length || Boolean(preset)} className={FIELD}>
                <option value="">Choose</option>
                {(candidate ? internships : []).map((i) => (
                  <option key={i.id} value={i.id}>{i.label}</option>
                ))}
              </select>
            </Field>
          ) : null}
          <div className={edit ? "grid gap-4 sm:grid-cols-[1fr_8rem]" : undefined}>
            <Field id={`${uid}-amt`} label={edit ? "Amount" : "Amount (₹)"} hint={edit ? "In rupees or dollars, not paise or cents." : "In rupees, not paise."}>
              <input id={`${uid}-amt`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} className={FIELD} />
            </Field>
            {edit ? (
              <Field id={`${uid}-cur`} label="Currency">
                <select id={`${uid}-cur`} value={currency} onChange={(e) => setCurrency(e.target.value as "INR" | "USD")} className={FIELD}>
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                </select>
              </Field>
            ) : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${uid}-ref`} label="Reference ID" hint="The bank reference (UTR).">
              <input id={`${uid}-ref`} autoComplete="off" maxLength={64} value={reference} onChange={(e) => setReference(e.target.value)} className={FIELD} />
            </Field>
            <Field id={`${uid}-pay`} label="Payment ID (optional)">
              <input id={`${uid}-pay`} autoComplete="off" maxLength={64} value={paymentId} onChange={(e) => setPaymentId(e.target.value)} className={FIELD} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field id={`${uid}-date`} label="Payment date">
              <DateInput id={`${uid}-date`} max={nowIst().date} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={FIELD} />
            </Field>
            <Field id={`${uid}-time`} label="Time (India)">
              <input id={`${uid}-time`} type="time" value={paidTime} onChange={(e) => setPaidTime(e.target.value)} className={FIELD} />
            </Field>
          </div>
          <Field id={`${uid}-notes`} label="Notes (optional)" hint="For the team only. The candidate does not see this.">
            <textarea id={`${uid}-notes`} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${FIELD} h-auto py-2`} />
          </Field>
          {error ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass({ variant: "outline", size: "md" })}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={buttonClass({ variant: "primary", size: "md" })}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              {edit ? "Save changes" : "Log payment"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
