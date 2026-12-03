"use client";

import { Loader2 } from "lucide-react";
import { useId, useState } from "react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import { CALL_DATE_MIN, FOLLOW_UP_NOTE_MAX, istDay, type CallNo, type FollowUp, type FollowUpTarget } from "@/lib/admin/follow-ups";
import { cn } from "@/lib/utils";

const FIELD = "mt-1.5 w-full rounded-xl border border-ink-300 bg-[color:var(--admin-panel)] px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring sm:text-sm";

/**
 * One call's date and note. Untouched call: "Mark done". Ticked call: "Save" (a new log row that edits the note and the
 * date) and "Undo Call N". The order rules (Call 2 after Call 1, no undoing Call 1 under Call 2) are enforced by the route;
 * the buttons only mirror them.
 */
export function CallDialog({ target, id, name, contact, f, call, onClose, onSaved }: {
  target: FollowUpTarget; id: string; name: string; /** Email and phone line under the name. */ contact?: string | null; f: FollowUp; call: CallNo | null;
  onClose: () => void; onSaved: (text: string) => void;
}) {
  return (
    <Dialog open={call !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        {call ? <Body key={`${id}-${call}`} target={target} id={id} name={name} contact={contact} f={f} call={call} onClose={onClose} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ target, id, name, contact, f, call, onClose, onSaved }: { target: FollowUpTarget; id: string; name: string; contact?: string | null; f: FollowUp; call: CallNo; onClose: () => void; onSaved: (text: string) => void }) {
  const uid = useId();
  const mark = call === 1 ? f.call1 : f.call2;
  const today = istDay(new Date());
  const [day, setDay] = useState(mark ? istDay(new Date(mark.at)) : today);
  const [note, setNote] = useState(mark?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undoBlocked = call === 1 && f.call2 !== null;

  async function send(done: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await csrfFetch("/api/admin/follow-ups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(done ? { targetType: target, targetId: id, call, done, note: note.trim() || undefined, calledAt: day } : { targetType: target, targetId: id, call, done }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setError(j.error ?? "Not saved. Try again.");
      onSaved(`${name}: Call ${call} ${!done ? "undone" : mark ? "saved" : "marked done"}.`);
      onClose();
    } catch {
      setError("Network problem. Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void send(true); }}>
      <DialogHeader>
        <DialogTitle>Call {call} · {name}</DialogTitle>
        {contact ? <p className="break-words text-sm text-text-subtle">{contact}</p> : null}
        <DialogDescription>{mark ? "Change the date or the note. The history keeps every save." : "When the call happened and what was said."}</DialogDescription>
      </DialogHeader>
      <div className="mt-4 space-y-4">
        <label htmlFor={`${uid}-day`} className="block text-sm font-medium text-foreground">
          Date
          <input id={`${uid}-day`} type="date" required value={day} min={CALL_DATE_MIN} max={today} onChange={(e) => setDay(e.target.value)} className={cn(FIELD, "h-11 nums")} />
        </label>
        <label htmlFor={`${uid}-note`} className="block text-sm font-medium text-foreground">
          Note <span className="font-normal text-text-subtle">(optional)</span>
          <textarea id={`${uid}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={FOLLOW_UP_NOTE_MAX} aria-describedby={`${uid}-count`} placeholder="What was said, what happens next" className={cn(FIELD, "py-2")} />
        </label>
        <p id={`${uid}-count`} className="nums -mt-2 text-xs text-text-subtle">{note.length} of {FOLLOW_UP_NOTE_MAX}</p>
        {error ? <p role="alert" className="text-sm text-[color:var(--color-danger)]">{error}</p> : null}
      </div>
      <DialogFooter className="mt-5">
        {mark ? (
          <button type="button" disabled={busy || undoBlocked} title={undoBlocked ? "Undo Call 2 first" : undefined} onClick={() => void send(false)} className={cn(buttonClass({ variant: "outline" }), "min-h-11 sm:mr-auto")}>
            {undoBlocked ? "Undo Call 2 first" : `Undo Call ${call}`}
          </button>
        ) : null}
        <button type="button" onClick={onClose} disabled={busy} className={cn(buttonClass({ variant: "outline" }), "min-h-11")}>Cancel</button>
        <button type="submit" disabled={busy || !day} className={cn(buttonClass({ variant: "primary" }), "min-h-11")}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {mark ? "Save" : "Mark done"}
        </button>
      </DialogFooter>
    </form>
  );
}
