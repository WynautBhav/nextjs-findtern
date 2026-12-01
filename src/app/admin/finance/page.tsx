import type { Metadata } from "next";

import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ComingUpCard, CurrencyCard, FinanceHero, FlowChart, GstCard, NeedsYou, rupees } from "@/components/admin/finance/overview-blocks";
import { AdminLoadError } from "@/components/admin/panel";
import type { FinanceOverview } from "@/lib/admin/finance/contract";
import { loadFinanceOverview } from "@/lib/admin/finance/overview-load";

export const metadata: Metadata = { title: "Finance · Admin" };
export const dynamic = "force-dynamic";

/**
 * Finance overview: the net figure and where it came from (the deep card), the months in and out beside what needs
 * someone, then GST, employer currency and money already promised. Every figure is a link to the filtered list behind it;
 * the numbers come from loadFinanceOverview only.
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
        <div className="grid gap-[var(--admin-gap)] lg:grid-cols-3">
          {/* Phone: what needs someone comes right after the net figure; desktop: it sits beside the chart. */}
          <div className="lg:col-span-3">
            <FinanceHero o={o} />
          </div>
          <FlowChart monthly={o.monthly} className="order-2 lg:order-none lg:col-span-2" />
          <NeedsYou alerts={o.alerts} className="order-1 lg:order-none" />
          <div className="order-3 lg:order-none">
            <ComingUpCard o={o} />
          </div>
          <div className="order-3 lg:order-none">
            <GstCard gst={o.gst} />
          </div>
          <div className="order-3 lg:order-none">
            <CurrencyCard c={o.employerCurrency} />
          </div>
        </div>
      ) : (
        <AdminLoadError what="the finance overview" retryHref="/admin/finance" />
      )}
    </div>
  );
}
