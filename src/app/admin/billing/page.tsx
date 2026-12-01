import type { Metadata } from "next";

import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { canWrite } from "@/lib/admin/permissions";
import { buildTab } from "@/lib/admin/billing/load";
import { BILLING_TABS, parseTab, TAB_LABEL } from "@/lib/admin/billing/types";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";

import { loadSurplusCredits, type SurplusRow } from "@/lib/admin/employer-credits-load";

import { BillingView } from "./billing-view";
import { CollegePayoutAlerts } from "./college-payout-alerts";
import { SurplusPanel } from "./surplus-panel";

export const metadata: Metadata = { title: "Billing · Admin" };
export const dynamic = "force-dynamic";

const SUBTITLE = {
  intern: "What students paid, how they paid, and the stipends paid out to candidates.",
  employer: "Employer orders, promo codes, refunds and Findtern Pro subscriptions.",
  college: "Seat batches bought by colleges, and what Findtern paid out to them.",
  all: "Money in and out across students, employers and colleges.",
} as const;

/** Billing: one place for money in and out, one tab per payer. Every figure opens the records behind it. */
export default async function AdminBillingPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const tab = parseTab(flattenParams(await searchParams).tab);
  const mayWrite = canWrite((await getSession())?.permissions, "/api/admin/billing/stipends");

  let summary: Awaited<ReturnType<typeof buildTab>>["summary"] | null = null;
  try {
    summary = (await buildTab(tab)).summary;
  } catch (error) {
    console.error("[admin/billing] load failed", error);
  }

  // Employer tab: timesheet surplus to roll over or refund (owner, 1 Dec 2026). A failed load hides the panel, never the tab.
  const surplus: SurplusRow[] | null = tab === "employer" ? await loadSurplusCredits().catch((error) => (console.error("[admin/billing] surplus load failed", error), null)) : null;

  return (
    <div className="space-y-6 lg:space-y-8">
      <AdminPageHeader title="Billing" subtitle={SUBTITLE[tab]} className="!mb-0" />
      <CollegePayoutAlerts />
      <AdminTabs label="Billing" active={tab} items={BILLING_TABS.map((t) => ({ key: t, label: TAB_LABEL[t], href: `/admin/billing?tab=${t}` }))} />
      {surplus ? <SurplusPanel rows={surplus} mayWrite={mayWrite} /> : null}
      {summary ? (
        <BillingView key={tab} summary={summary} mayLog={mayWrite && tab === "intern"} />
      ) : (
        <Panel>
          <AdminLoadError what="billing" retryHref={`/admin/billing?tab=${tab}`} />
        </Panel>
      )}
    </div>
  );
}
