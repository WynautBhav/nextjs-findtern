"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A page's views, one click apart (Pipeline's Proposals | Meetings, and the combined sidebar items' toggles). Plain links
 * (each view has its own URL, so the back button and a bookmark keep the view), with `aria-current` on the open one. A
 * segment's count is the same figure as the sidebar badge, so the two never disagree. With fewer than two segments there
 * is nothing to switch, so the control is not drawn. On a phone a wide toggle scrolls sideways, and the open view is
 * brought into sight inside it (never by scrolling the page).
 */
export type Segment = { key: string; label: string; href: string; count: number | null; note: string };

export function SegmentToggle({ label, active, segments, className }: { label: string; active: string; segments: readonly Segment[]; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    const on = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [active]);
  if (segments.length < 2) return null;
  return (
    <nav ref={ref} aria-label={label} className={cn("inline-flex w-full max-w-full overflow-x-auto rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden bg-[color:var(--admin-panel-2)] p-1 sm:w-auto", className)}>
      {segments.map((s) => {
        const on = s.key === active;
        return (
          <Link
            key={s.key}
            href={s.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors duration-150 motion-reduce:transition-none sm:min-h-10 sm:flex-none sm:px-4",
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "text-text-subtle hover:bg-[color:var(--admin-panel)] hover:text-foreground",
            )}
          >
            {s.label}
            {s.count != null ? (
              <span
                title={`${formatNumber(s.count)} ${s.note}`}
                className={cn("nums inline-flex min-w-6 justify-center rounded-full px-1.5 text-xs font-semibold leading-5", on ? "bg-white/20" : "bg-ink-100 text-ink-700")}
              >
                {formatNumber(s.count)}
                <span className="sr-only"> {s.note}</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** The Pipeline page's two views: Proposals | Meetings. A view the admin may not open is left out. */
export type PipelineSegment = Segment & { key: "proposals" | "meetings" };

export function PipelineToggle({ active, segments }: { active: PipelineSegment["key"]; segments: PipelineSegment[] }) {
  return <SegmentToggle label="Pipeline view" active={active} segments={segments} />;
}
