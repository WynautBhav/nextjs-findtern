"use client";

import { useCallback, useMemo, useRef } from "react";

/**
 * Focus goes back to the button that opened a dialog. A dialog opened from state (no Radix Trigger) left focus on the
 * page body when it closed, so a keyboard user started again from the top (browser pass, 4 Dec 2026). Call `remember()`
 * when opening and `restore()` after closing; a button that left the page meanwhile (the row re-rendered) is skipped.
 */
export function useReturnFocus() {
  const el = useRef<HTMLElement | null>(null);
  const remember = useCallback(() => {
    el.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  }, []);
  const restore = useCallback(() => {
    const target = el.current;
    el.current = null;
    if (target) window.setTimeout(() => (target.isConnected ? target.focus() : undefined), 0);
  }, []);
  return useMemo(() => ({ remember, restore }), [remember, restore]);
}
