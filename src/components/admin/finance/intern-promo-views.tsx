import Link from "next/link";

import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * A list's views as one segmented control of links, each with the count it opens (the Intern screens' Active / Past and
 * guarantee status views). Links, so a view has its own URL; the current one carries aria-current.
 */
export function ViewTabs({ label, items }: { label: string; items: { key: string; label: string; count: number; href: string; active: boolean }[] }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <nav aria-label={label} className="inline-flex gap-1 rounded-full bg-[color:var(--admin-panel-2)] p-1">
        {items.map((v) => (
          <Link
            key={v.key}
            href={v.href}
            aria-current={v.active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors max-lg:min-h-11",
              FOCUS,
              v.active ? "bg-[color:var(--admin-panel)] font-medium text-foreground shadow-[0_1px_2px_rgb(15_30_25/0.08)]" : "text-text-subtle hover:text-foreground",
            )}
          >
            {v.label}
            <span className="nums tabular-nums text-xs text-text-subtle">{v.count}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
