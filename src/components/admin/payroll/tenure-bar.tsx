import type { Tenure } from "@/lib/admin/payroll/contract";
import { cn } from "@/lib/utils";

/**
 * The 12-block tenure bar of one payroll: a block per month of the current contract year. Completed months are solid green,
 * the running month a static ring (no pulse), the rest an empty rule-coloured block. Past payrolls pass `ended`: no running month.
 * On first paint the solid blocks fill left to right, 30 ms apart (CSS only, switched off under reduced motion).
 */
const CSS = `@media (prefers-reduced-motion: no-preference){
.ft-tenure-fill{transform-origin:left center;animation:ft-tenure-fill 240ms ease-out both;animation-delay:calc(var(--i) * 30ms)}
@keyframes ft-tenure-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
}`;

export function TenureBar({ tenure, ended = false, className }: { tenure: Tenure; ended?: boolean; className?: string }) {
  const { year, monthIndex, completedInYear } = tenure;
  const label = ended ? `Year ${year}, ${completedInYear} of 12 months completed` : `Year ${year}, month ${monthIndex} of 12`;
  return (
    <div role="img" aria-label={label} className={cn("inline-flex flex-col gap-1.5", className)}>
      {/* React hoists and de-duplicates this one rule set, however many bars are on the page. */}
      <style href="ft-tenure-bar" precedence="default">{CSS}</style>
      <span aria-hidden className="nums text-xs font-medium text-text-subtle">
        Year {year}
      </span>
      <span aria-hidden className="flex gap-[3px]">
        {Array.from({ length: 12 }, (_, i) => {
          const done = i < completedInYear;
          const running = !ended && i + 1 === monthIndex && !done;
          return (
            <span
              key={i}
              style={done ? ({ "--i": i } as React.CSSProperties) : undefined}
              className={cn(
                "h-3 w-3 rounded-[3px]",
                done ? "ft-tenure-fill bg-success" : "bg-[color:var(--admin-rule)]",
                running && "bg-success-soft ring-2 ring-success ring-offset-1 ring-offset-[color:var(--admin-panel)]",
              )}
            />
          );
        })}
      </span>
    </div>
  );
}
