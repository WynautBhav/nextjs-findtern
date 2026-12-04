import { formatMoney } from "@/lib/format";

const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });

/**
 * `6 months / ₹96,000 / ₹48,000` with the paid part and the part still to come as one bar (the Intern stipend table's bar).
 * Shared by Employers › Stipend and Employers › Refunds, so the payment cycle reads the same on both.
 */
export function CycleBar({ months, totalMinor, receivedMinor, remainingMinor, currency }: { months: number; totalMinor: number; receivedMinor: number; remainingMinor: number; currency: string }) {
  const whole = Math.max(1, totalMinor, receivedMinor + remainingMinor);
  const seg = (v: number) => `${(Math.max(0, v) / whole) * 100}%`;
  return (
    <div className="min-w-max">
      <p className="nums whitespace-nowrap tabular-nums">
        <span className="text-text-subtle">{months} {months === 1 ? "month" : "months"} / </span>
        <span title="Book value of the engagement">{m(totalMinor, currency)}</span>
        <span className="text-text-subtle"> / </span>
        <span className="font-semibold" title="Still to come in">{m(remainingMinor, currency)}</span>
      </p>
      <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]" role="img" aria-label={`${m(receivedMinor, currency)} received, ${m(remainingMinor, currency)} still to come`}>
        <span className="h-full bg-[color:var(--admin-tile)] transition-[width] duration-500 motion-reduce:transition-none" style={{ width: seg(receivedMinor) }} />
        <span className="h-full bg-[color:var(--admin-bar-tint)]" style={{ width: seg(remainingMinor) }} />
      </div>
    </div>
  );
}
