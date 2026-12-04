import { cn } from "@/lib/utils";

/**
 * One segment per month of the internship (owner ask, 4 Dec: "Month 2 of 6" is six segments, the first two green).
 * Months before this payment are pale green, the months this payment covers solid green, the rest empty. The segments
 * fill left to right once, on first paint; reduced motion shows them filled at once.
 */
export function MonthSegments({ from, to, of, className }: { from: number; to: number; of: number; className?: string }) {
  return (
    <span role="img" aria-label={from === to ? `Month ${from} of ${of}` : `Months ${from} to ${to} of ${of}`} className={cn("flex h-1.5 w-full min-w-16 gap-0.5", className)}>
      {Array.from({ length: of }, (_, i) => {
        const k = i + 1;
        return (
          <span key={k} className="h-full flex-1 overflow-hidden rounded-full bg-[color:var(--admin-rule)]">
            {k <= to ? (
              <span
                className={cn(
                  "block h-full origin-left animate-[admin-reveal-x_320ms_cubic-bezier(0.23,1,0.32,1)_both] motion-reduce:animate-none",
                  k >= from ? "bg-success" : "bg-success/35",
                )}
                style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
              />
            ) : null}
          </span>
        );
      })}
    </span>
  );
}
