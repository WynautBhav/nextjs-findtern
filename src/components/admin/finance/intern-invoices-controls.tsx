"use client";

import { useId, useRef, useState } from "react";
import { Columns3 } from "lucide-react";

import { FILTER_BUTTON, FILTER_CONTROL, FilterField } from "@/components/admin/filter-controls";
import { useUrlTableState } from "@/components/admin/use-url-table-state";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** The Total band: a least and a most, in rupees. Each applies after a pause, like Search, and is its own URL param (`min`, `max`). */
function RupeeField({ param, label }: { param: "min" | "max"; label: string }) {
  const id = useId();
  const { searchParams, set } = useUrlTableState();
  const urlValue = searchParams.get(param) ?? "";
  const [term, setTerm] = useState(urlValue);
  // Follow an outside change (back button, "Clear") without an effect: adjust during render.
  const [lastUrl, setLastUrl] = useState(urlValue);
  if (urlValue !== lastUrl) {
    setLastUrl(urlValue);
    setTerm(urlValue);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function change(next: string) {
    setTerm(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const v = next.trim();
      // Only a real amount is applied; half-typed text waits.
      if (!v || /^\d{1,9}(\.\d{1,2})?$/.test(v)) set(param, v || null);
    }, 400);
  }
  return (
    <FilterField label={label} htmlFor={id} className="w-28 max-sm:flex-1">
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={term}
        onChange={(e) => change(e.target.value)}
        placeholder="Any"
        className={cn(FILTER_CONTROL, "w-full tabular-nums")}
      />
    </FilterField>
  );
}

export function InvoiceTotalRange() {
  return (
    <>
      <RupeeField param="min" label="Total from (₹)" />
      <RupeeField param="max" label="Total to (₹)" />
    </>
  );
}

/** Opt-in columns: each tick adds or removes that column from the table and from the CSV (`?cols=date,college`). */
export function InvoiceColumnsMenu({ options, active }: { options: { key: string; label: string }[]; active: string[] }) {
  const { set } = useUrlTableState();
  function toggle(key: string, on: boolean) {
    const next = options.map((o) => o.key).filter((k) => (k === key ? on : active.includes(k)));
    set("cols", next.length ? next.join(",") : null, { keepPage: true });
  }
  return (
    <FilterField>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={FILTER_BUTTON}>
            <Columns3 className="size-4" aria-hidden />
            Columns
            {active.length ? <span className="nums rounded-full bg-[color:var(--admin-bar-tint)] px-1.5 text-xs text-foreground">{active.length}</span> : null}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-44">
          {options.map((o) => (
            <DropdownMenuCheckboxItem
              key={o.key}
              checked={active.includes(o.key)}
              onCheckedChange={(on) => toggle(o.key, on === true)}
              // Keep the menu open so both columns can be ticked in one visit.
              onSelect={(e) => e.preventDefault()}
            >
              {o.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </FilterField>
  );
}
