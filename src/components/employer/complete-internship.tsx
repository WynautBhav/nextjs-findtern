"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";

/**
 * "Mark internship completed?": the employer's call once every month is approved
 * (POST /api/proposals/[id]/complete). Radix traps focus, closes on Escape and
 * returns focus to the opener; the dialog's own motion respects reduced motion.
 * `onClose` runs after the dialog closes so the caller can refresh the page.
 */
export function CompleteInternshipDialog({ proposalId, open, onOpenChange, onClose }: { proposalId: string; open: boolean; onOpenChange: (open: boolean) => void; onClose?: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function complete() {
    setBusy(true);
    setError("");
    try {
      const res = await csrfFetch(`/api/proposals/${encodeURIComponent(proposalId)}/complete`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "That didn't go through. Nothing changed - try again.");
        return;
      }
      // Refresh only when the dialog closes: the page drops the button once completed, which would unmount this message.
      setDone(true);
    } catch {
      setError("You appear to be offline. Nothing changed.");
    } finally {
      setBusy(false);
    }
  }

  function change(next: boolean) {
    onOpenChange(next);
    if (next) return;
    setError("");
    if (done) router.refresh();
    onClose?.();
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{done ? "Internship completed" : "Mark internship completed?"}</DialogTitle>
          <DialogDescription>
            {done ? "Thank you. The intern has been notified." : "Every month is approved. Completing it closes the internship and can't be undone."}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <button type="button" onClick={() => change(false)} className={buttonClass({ variant: "outline", size: "sm", className: "min-h-11" })}>
            {done ? "Close" : "Not now"}
          </button>
          {done ? null : (
            <button type="button" onClick={() => void complete()} disabled={busy} className={buttonClass({ variant: "primary", size: "sm", className: "min-h-11" })}>
              {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
              Mark completed
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The persistent button; the page renders it only while the hire is completable. */
export function CompleteInternshipButton({ proposalId, className }: { proposalId: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass({ variant: "primary", size: "sm", className: `min-h-11 ${className ?? ""}` })}>
        <BadgeCheck className="size-4" aria-hidden />
        Mark internship completed
      </button>
      <CompleteInternshipDialog proposalId={proposalId} open={open} onOpenChange={setOpen} />
    </>
  );
}
