import type { Metadata } from "next";

import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerCurrency, InOutChart, MoneyTree, NeedsYou, rupees } from "@/components/admin/finance/overview-blocks";
import { AdminLoadError } from "@/components/admin/panel";
import type { FinanceOverview } from "@/lib/admin/finance/contract";
import { loadFinanceOverview } from "@/lib/admin/finance/overview-load";

export const metadata: Metadata = { title: "Finance · Admin" };
export const dynamic = "force-dynamic";

/**
 * Finance overview: where the money is (pinned left), what needs someone (right, first), the year in and out, and the
 * employer ₹/$ split. Every figure is a link to the filtered list behind it; the numbers come from loadFinanceOverview only.
 */
export default async function FinanceOverviewPage() {
  let o: FinanceOverview | null = null;
  try {
    o = await loadFinanceOverview();
  } catch (error) {
    console.error("[admin/finance] overview load failed", error);
  }

  const waiting = o?.alerts.reduce((n, a) => n + (a.count > 0 ? 1 : 0), 0) ?? 0;
  const subtitle = o ? `${waiting ? `${waiting} ${waiting === 1 ? "queue needs" : "queues need"} you` : "Nothing waiting"} · ${rupees(o.revenue.value)} net received` : undefined;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="overview" subtitle={subtitle} />
      {o ? (
        <div className="grid items-start gap-[var(--admin-gap)] lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          {/* Phone: what needs someone comes first; desktop: it heads the right column beside the pinned money column. */}
          <div className="lg:hidden">
            <NeedsYou alerts={o.alerts} />
          </div>
          <MoneyTree o={o} />
          <div className="min-w-0 space-y-[var(--admin-gap)]">
            <div className="hidden lg:block">
              <NeedsYou alerts={o.alerts} />
            </div>
            <InOutChart monthly={o.monthly} />
            <EmployerCurrency c={o.employerCurrency} />
          </div>
        </div>
      ) : (
        <AdminLoadError what="the finance overview" retryHref="/admin/finance" />
      )}
    </div>
  );
}
