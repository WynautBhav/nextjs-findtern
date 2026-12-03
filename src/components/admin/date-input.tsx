"use client";

import { forwardRef, useRef } from "react";
import { CalendarDays } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Admin date fields open a calendar when clicked (owner spec, 3 Dec 2026: "clickable calendar date picker"). A native
 * date input only opens it from its small icon in most browsers; `showPicker()` opens it from anywhere in the field.
 * Keyboard entry is unchanged, and a browser without `showPicker` keeps its own picker.
 */
export function openPicker(el: HTMLInputElement | null) {
  try {
    el?.showPicker?.();
  } catch {
    // Not allowed here (no user gesture, or a read-only field): the field still takes typing.
  }
}

/** `<input type="date">` that opens its calendar on click. Same props as the input. */
export const DateInput = forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">>(function DateInput({ onClick, className, ...props }, ref) {
  return (
    <input
      ref={ref}
      type="date"
      {...props}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented && !props.disabled && !props.readOnly) openPicker(e.currentTarget);
      }}
      className={cn("cursor-pointer", className)}
    />
  );
});

/**
 * A calendar button for a typed DD/MM/YYYY field: opens the native calendar and hands back the picked day as ISO
 * YYYY-MM-DD. The native input sits under the button, so the calendar opens next to it.
 */
export function CalendarButton({ value, onPick, label, min, max, className }: { value: string; onPick: (iso: string) => void; label: string; min?: string; max?: string; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className={cn("absolute top-1/2 right-1.5 -translate-y-1/2", className)}>
      <input
        ref={ref}
        type="date"
        tabIndex={-1}
        aria-hidden
        value={value}
        min={min}
        max={max}
        onChange={(e) => e.target.value && onPick(e.target.value)}
        className="pointer-events-none absolute inset-0 size-full opacity-0"
      />
      <button
        type="button"
        onClick={() => openPicker(ref.current)}
        aria-label={label}
        className="relative grid size-8 place-items-center rounded-md text-text-subtle transition-colors hover:bg-ink-100 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <CalendarDays aria-hidden className="size-4" />
      </button>
    </span>
  );
}
