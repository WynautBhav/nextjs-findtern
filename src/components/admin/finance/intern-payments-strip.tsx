import Link from "next/link";

import { PAYMENT_TYPES, internTabPath, type PaymentType } from "@/lib/admin/finance/contract";
import type { PaymentStrip } from "@/lib/admin/finance/intern-payments";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const TABS: { key: "total" | PaymentType; label: string }[] = [
  { key: "total", label: "Total paid" },
  { key: "refund", label: PAYMENT_TYPES.refund },
  { key: "stipend", label: PAYMENT_TYPES.stipend },
  { key: "payroll", label: PAYMENT_TYPES.payroll },
  { key: "bonus", label: PAYMENT_TYPES.bonus },
];

/**
 * The five figures of Payments to candidates, each one a link that filters the list below to it (`?type=`; "Total paid"
 * has none). The figure on screen is what the link opens: the rows below add up to the selected one. One container split
 * by 1px rules; the selected cell has a 2px ink rule (and a tone step on a phone, where the cells are a 2-up grid).
 * `q` is kept so a search carries across; `status` is dropped, a tab always opens the plain list.
 */
/** Five money figures share a row: one with lakhs and paise (₹6,78,255.00) steps down a size so it never spills its cell. */
const fits = (minor: number) => (formatMoney(minor, "INR", { zeroLabel: false, decimals: 2 }).length > 10 ? "text-lg sm:text-xl" : "text-xl sm:text-2xl");

export function PaymentStripTabs({ strip, active, q }: { strip: PaymentStrip; active: PaymentType | undefined; q: string }) {
  return (
    <nav aria-label="Payment types">
      <ul className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-rule)] shadow-[var(--admin-shadow)] lg:grid-cols-5">
        {TABS.map((t, i) => {
          const on = (t.key === "total" ? undefined : t.key) === active;
          const params = new URLSearchParams();
          if (t.key !== "total") params.set("type", t.key);
          if (q) params.set("q", q);
          const query = params.toString();
          return (
            <li key={t.key} className={cn("bg-[color:var(--admin-panel)]", TABS.length % 2 === 1 && i === TABS.length - 1 && "col-span-2 lg:col-span-1")}>
              <Link
                href={query ? `${internTabPath("payments")}?${query}` : internTabPath("payments")}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "block min-h-11 px-[var(--admin-pad-panel)] py-4 text-foreground transition-colors hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  on && "bg-[color:var(--admin-panel-2)] shadow-[inset_0_-2px_0_0_currentColor] lg:bg-transparent",
                )}
              >
                <span className={cn("block text-sm", on ? "font-medium text-foreground" : "text-text-subtle")}>{t.label}</span>
                <span className={cn("nums mt-1 block whitespace-nowrap tabular-nums tracking-[-0.01em] text-foreground", fits(strip[t.key]), on ? "font-medium" : "font-normal")}>
                  {formatMoney(strip[t.key], "INR", { zeroLabel: false, decimals: 2 })}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
