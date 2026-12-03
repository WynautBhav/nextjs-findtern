"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleSlash, Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { onRadioKeys, radioTab } from "@/components/intern/onboarding/fields";
import { csrfFetch } from "@/lib/client-fetch";
import { cn } from "@/lib/utils";
import { fieldClass } from "@/components/employer/ui-tokens";
import { CompleteInternshipDialog } from "@/components/employer/complete-internship";

/**
 * Approve or send back a submitted timesheet, in place. Approving takes an
 * optional note (legacy managerNote, EMH-24); sending back needs a reason
 * the intern can act on. One textarea, two outcomes, no modal: this is the
 * screen employers use most, and a dialog per click slowed it down.
 *
 * Approve stays off while any day has no status (QA-005): the server refuses
 * it anyway, and the employer can fill the days in the grid or send the
 * sheet back instead.
 */
export function TimesheetDecision({ timesheetId, unfilled = 0 }: { timesheetId: string; unfilled?: number }) {
  const router = useRouter();
  const [mode, setMode] = useState<"approve" | "reject">("approve");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Approving can't be undone, so it takes a second, deliberate tap (QA-132).
  const [confirming, setConfirming] = useState(false);
  // Set when this approval finished the last month: offer "Mark internship completed" before the page refreshes.
  const [completeFor, setCompleteFor] = useState<string | null>(null);
  const approveBlocked = mode === "approve" && unfilled > 0;
  const noteId = useId();
  const errorId = `${noteId}-error`;
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Cancel returns focus to the button that opened the confirmation; a mode switch must not steal it from the radio.
  const returnFocus = useRef(false);

  useEffect(() => {
    if (confirming) {
      returnFocus.current = true;
      confirmRef.current?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);

  async function decide() {
    if (mode === "reject" && !note.trim()) {
      setError("Say what needs fixing. The intern sees this.");
      noteRef.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await csrfFetch(`/api/timesheets/${encodeURIComponent(timesheetId)}/decision`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: mode === "approve" ? "approved" : "rejected", reason: note.trim() || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "That didn't go through. Nothing changed - try again.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (data.completionReady && data.proposalId) setCompleteFor(String(data.proposalId));
      else router.refresh();
    } catch {
      setError("You appear to be offline. Nothing changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <CompleteInternshipDialog proposalId={completeFor ?? ""} open={completeFor !== null} onOpenChange={(o) => !o && setCompleteFor(null)} onClose={() => router.refresh()} />
      <div role="radiogroup" aria-label="Decision" onKeyDown={onRadioKeys} className="grid grid-cols-2 gap-1 rounded-apple-md bg-ink-100 p-1">
        {(
          [
            ["approve", "Approve", CheckCircle2],
            ["reject", "Send back", CircleSlash],
          ] as const
        ).map(([value, label, Icon], i) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            tabIndex={radioTab(mode === value, i, true)}
            onClick={() => {
              setMode(value);
              setError("");
              returnFocus.current = false;
              setConfirming(false);
            }}
            className={cn(
              "apple-spring inline-flex min-h-11 items-center justify-center gap-1.5 rounded-apple-sm text-sm font-medium",
              mode === value ? "bg-white text-ink-900 shadow-xs" : "text-ink-600 hover:text-ink-900",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-ink-800">
          {mode === "approve" ? "Note to the intern (optional)" : "What needs fixing"}
        </span>
        <textarea
          ref={noteRef}
          id={noteId}
          aria-invalid={error && mode === "reject" ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={1000}
          placeholder={mode === "approve" ? "Thanks - great month." : "Wednesday 12th should be a fixed off, not present."}
          className={cn(fieldClass, "py-2.5 leading-relaxed")}
        />
      </label>
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {mode === "approve" && confirming ? (
        <div className="grid gap-2" role="group" aria-label="Confirm approval">
          <button ref={confirmRef} type="button" onClick={decide} disabled={busy} className={buttonClass({ variant: "primary", block: true })}>
            {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            Yes, approve and lock
          </button>
          <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={buttonClass({ variant: "outline", block: true })}>
            Cancel
          </button>
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => (mode === "approve" ? setConfirming(true) : void decide())}
          disabled={busy || approveBlocked}
          aria-describedby={approveBlocked ? "decision-help" : undefined}
          className={buttonClass({ variant: mode === "approve" ? "primary" : "dark", block: true })}
        >
          {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
          {mode === "approve" ? "Approve timesheet" : "Send back to the intern"}
        </button>
      )}
      <p id="decision-help" className="text-sm leading-relaxed text-ink-600">
        {approveBlocked
          ? `${unfilled} day${unfilled === 1 ? " has" : "s have"} no status. Set each day in the grid, or send the sheet back for the intern to fill in.`
          : mode === "approve"
            ? "Approving locks these days for billing, and the intern is paid for the days marked present. It can't be undone."
            : "The intern sees your reason, corrects the days and sends it again."}
      </p>
    </div>
  );
}
