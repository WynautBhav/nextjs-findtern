"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buttonClass } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/components/employer/ui-tokens";
import { WITHDRAW_REASON_MAX, WITHDRAW_REASON_MIN } from "@/lib/proposal-withdrawal";
import { cn } from "@/lib/utils";

/**
 * The one "Withdraw this offer?" dialog for every employer screen (proposals list and the proposal page): the reason is
 * required (proposal-withdrawal.ts, also enforced by the status route) and is seen by Findtern only.
 */
export function WithdrawOfferDialog({
  open,
  busy,
  error,
  summary,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  error?: string;
  /** "Role · candidate" line, when the screen has it. */
  summary?: React.ReactNode;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const ready = reason.trim().length >= WITHDRAW_REASON_MIN;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !busy) {
          setReason("");
          onCancel();
        }
      }}
    >
      <DialogContent className="rounded-apple-xl sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle className="text-lg font-semibold text-ink-900">Withdraw this offer?</DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-ink-600">
            The candidate can no longer accept it, and they are told. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        {summary ? <p className="rounded-apple-md bg-ink-50 px-4 py-3 text-sm text-ink-800">{summary}</p> : null}
        <div>
          <label htmlFor="withdraw-reason" className={labelClass}>
            Why are you withdrawing it?
          </label>
          <textarea
            id="withdraw-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={WITHDRAW_REASON_MAX}
            rows={3}
            required
            disabled={busy}
            aria-describedby={error ? "withdraw-reason-note withdraw-reason-error" : "withdraw-reason-note"}
            aria-invalid={error ? true : undefined}
            className={cn(fieldClass, "mt-1.5 resize-y py-2")}
          />
          <p id="withdraw-reason-note" className="mt-1.5 text-xs text-text-subtle">
            At least {WITHDRAW_REASON_MIN} characters. Only Findtern sees this.
          </p>
        </div>
        {error ? (
          <p id="withdraw-reason-error" role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <button
            type="button"
            onClick={() => {
              setReason("");
              onCancel();
            }}
            disabled={busy}
            className={buttonClass({ variant: "outline", size: "sm" })}
          >
            Keep it
          </button>
          <button type="button" onClick={() => onConfirm(reason.trim())} disabled={busy || !ready} className={buttonClass({ variant: "dark", size: "sm" })}>
            {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            Withdraw offer
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
