"use client";

import { Check } from "lucide-react";

import { shortDay, type CallNo, type FollowUp } from "@/lib/admin/follow-ups";
import { cn } from "@/lib/utils";

/**
 * Call 1 and Call 2 side by side. Each chip says its state in words ("done 28 Nov", "not yet"), so it never rests on the
 * tick or on colour. A chip opens the call's dialog (date and note); Call 2 waits for Call 1.
 */
const CHIP = "inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[0.8125rem]";

export function FollowUpMarks({ f, canWrite, busy, onOpen, name }: { f: FollowUp; canWrite: boolean; busy: boolean; onOpen: (call: CallNo) => void; name: string }) {
  const call = (n: CallNo) => {
    const mark = n === 1 ? f.call1 : f.call2;
    const locked = n === 2 && !f.call1;
    const why = locked ? "Mark Call 1 first" : mark ? `Edit or undo Call ${n}` : `Mark Call ${n} done`;
    const body = mark ? (
      <>
        <Check className="size-3.5" aria-hidden />
        <span className="sr-only">done</span>
        <span className="nums">{shortDay(mark.at)}</span>
      </>
    ) : <span className="text-text-subtle">not yet</span>;
    if (!canWrite) {
      return <span className={cn(CHIP, mark ? "bg-brand-50 text-brand-800" : "bg-[color:var(--admin-panel-2)]")}>Call {n} {body}</span>;
    }
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Call ${n} for ${name}: ${mark ? `done ${shortDay(mark.at)}` : "not yet"}. ${why}.`}
        title={why}
        disabled={busy || locked}
        onClick={() => onOpen(n)}
        className={cn(
          CHIP,
          "border transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
          mark ? "border-transparent bg-brand-50 font-medium text-brand-800 hover:bg-brand-100" : "border-ink-200 bg-transparent text-foreground hover:bg-[color:var(--admin-panel-2)]",
        )}
      >
        Call {n} {body}
      </button>
    );
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {call(1)}
      {call(2)}
    </span>
  );
}
