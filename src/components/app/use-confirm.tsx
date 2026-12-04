"use client";

import { useCallback, useRef, useState } from "react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReturnFocus } from "@/components/ui/return-focus";

type Ask = {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Extra content under the text, e.g. an uncontrolled <textarea ref> the caller reads after "Yes". */
  extra?: React.ReactNode;
};

/**
 * An in-page confirm for destructive actions (admin, intern, employer), in place of
 * window.confirm (QA-145 and its follow-up): a browser driver dismisses the
 * native dialog, it can't be styled or read with the rest of the page, and it
 * looked like a dead button. `await ask({...})` resolves true on "Yes",
 * false on Cancel / Esc / outside click; render `dialog` once in the
 * component.
 */
export function useConfirm() {
  const focus = useReturnFocus();
  const [current, setCurrent] = useState<Ask | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((a: Ask) => {
    focus.remember();
    setCurrent(a);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, [focus]);

  const settle = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setCurrent(null);
    focus.restore();
  };

  const dialog = (
    <Dialog open={current !== null} onOpenChange={(open) => (!open ? settle(false) : undefined)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{current?.title}</DialogTitle>
          <DialogDescription>{current?.body}</DialogDescription>
        </DialogHeader>
        {current?.extra}
        <DialogFooter>
          {/* Cancel takes the focus: Enter on a focused delete is the one
              keyboard slip that can't be undone. */}
          <button type="button" autoFocus onClick={() => settle(false)} className={buttonClass({ variant: "outline", size: "sm" })}>
            {current?.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            className={buttonClass({ variant: current?.destructive === false ? "primary" : "dark", size: "sm" })}
          >
            {current?.confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { ask, dialog };
}
