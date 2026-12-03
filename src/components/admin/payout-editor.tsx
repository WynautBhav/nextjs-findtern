"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { sendInline } from "@/components/admin/inline-control";
import { PersonLine } from "@/components/admin/person-line";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DateInput } from "@/components/admin/date-input";

const FIELD =
  "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm touch:h-11 disabled:opacity-60";

/** Now in India time, as the `YYYY-MM-DD` and `HH:mm` the inputs and the API use (the server reads them as India time). */
function istNow() {
  const iso = new Date(Date.now() + 330 * 60_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/**
 * Row-level payout editor for the payout and transaction tables: one button, "Mark paid", that opens a dialog.
 *
 * Bank transfers happen outside the app, so the dialog asks for what the ledger needs: the bank Reference ID (required),
 * the date and time it was paid (now by default, never in the future) and an optional note for the team. OK marks it
 * paid in one step (the API repeats every check). "Mark failed" is in the same dialog for a transfer that did not go
 * through. Only a pending payout can be settled (ADP-31); a settled one is history, so nothing renders for it when
 * `status` is passed.
 *
 * The note is an ops note (`raw.opsNote`); the payout's `notes` column keeps its legacy meaning, the role name in the
 * stipend email (DB-17).
 */
export function PayoutEditor({
  payoutId,
  initialReference,
  initialNote,
  status,
  summary,
  person,
  onSaved,
}: {
  payoutId: string;
  initialReference: string | null;
  initialNote?: string | null;
  /** Current status; when given and not pending, nothing is rendered. */
  status?: string;
  /** One line saying which payout this is, e.g. "₹2,000 completion bonus to Sana Kapoor". */
  summary?: string;
  /** Who is being paid: shown with email and phone under the summary (admin only). */
  person?: { name: string; email: string | null; phone: string | null };
  /** Called once after the ledger accepted the change, before the page refreshes (the dashboard peek uses it to clear the row). */
  onSaved?: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState(initialReference ?? "");
  const [paidOn, setPaidOn] = useState("");
  const [paidTime, setPaidTime] = useState("");
  const [note, setNote] = useState(initialNote ?? "");
  const [saving, setSaving] = useState<"paid" | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (status !== undefined && status !== "pending") return null;

  function show() {
    const now = istNow();
    setReference(initialReference ?? "");
    setPaidOn(now.date);
    setPaidTime(now.time);
    setNote(initialNote ?? "");
    setError(null);
    setOpen(true);
  }

  async function save(choice: "paid" | "failed") {
    const ref = reference.trim();
    const body: Record<string, unknown> = { status: choice, referenceId: ref || null };
    if (choice === "paid") {
      // Said here too, so a missing reference or a future time is named before a request goes out (QA-103).
      if (!ref) return setError("Add the bank reference to mark it paid.");
      if (!paidOn || !paidTime) return setError("Pick the date and time it was paid.");
      const now = istNow();
      if (`${paidOn}T${paidTime}` > `${now.date}T${now.time}`) return setError("The paid time cannot be in the future.");
      body.paidOn = paidOn;
      body.paidTime = paidTime;
    }
    if (note.trim() !== (initialNote ?? "").trim()) body.opsNote = note.trim() || null;
    setSaving(choice);
    setError(null);
    const result = await sendInline({ url: `/api/admin/payouts/${encodeURIComponent(payoutId)}`, method: "PATCH" }, body);
    setSaving(null);
    if (!result.ok) return setError(result.error);
    onSaved?.();
    setOpen(false);
    router.refresh();
  }

  const busy = saving !== null;
  return (
    <div className="min-w-0">
      <button type="button" onClick={show} className={buttonClass({ variant: "outline", size: "sm" })}>
        Mark paid
        <span className="sr-only"> (record this payout as paid or failed)</span>
      </button>
      <Dialog open={open} onOpenChange={(next) => !next && !busy && setOpen(false)}>
        <DialogContent className="max-w-[calc(100%-1rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mark payout paid</DialogTitle>
            <DialogDescription>{summary ?? "Record the bank transfer you made."}</DialogDescription>
          </DialogHeader>
          {person ? <PersonLine name={person.name} email={person.email} phone={person.phone} className="rounded-md border border-ink-200 px-3 py-2 text-sm" /> : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save("paid");
            }}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-ref`} className="text-sm font-medium text-foreground">
                Reference ID
              </label>
              <input
                id={`${uid}-ref`}
                autoFocus
                required
                autoComplete="off"
                maxLength={64}
                placeholder="UTR / NEFT reference"
                value={reference}
                onChange={(e) => {
                  setReference(e.target.value);
                  setError(null);
                }}
                aria-describedby={error ? `${uid}-err` : undefined}
                className={FIELD}
              />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium text-foreground">Paid date and time (India time)</legend>
              <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
                <DateInput aria-label="Paid date" required max={istNow().date} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={FIELD} />
                <input type="time" aria-label="Paid time" required value={paidTime} onChange={(e) => setPaidTime(e.target.value)} className={FIELD} />
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-note`} className="text-sm font-medium text-foreground">
                Note for the team (optional)
              </label>
              <textarea id={`${uid}-note`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={`${FIELD} h-auto py-2`} />
            </div>
            {error ? (
              <p id={`${uid}-err`} role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button type="button" onClick={() => void save("failed")} disabled={busy} className={buttonClass({ variant: "ghost", size: "md" })}>
                {saving === "failed" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                Mark failed
              </button>
              <span className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} disabled={busy} className={buttonClass({ variant: "outline", size: "md" })}>
                  Cancel
                </button>
                <button type="submit" disabled={busy} className={buttonClass({ variant: "primary", size: "md" })}>
                  {saving === "paid" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  OK
                </button>
              </span>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
