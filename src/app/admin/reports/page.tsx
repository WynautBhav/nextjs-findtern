import type { Metadata } from "next";
import { Suspense } from "react";

import { Download } from "lucide-react";

import { AdminPageHeader } from "@/components/admin/panel";
import { ADMIN_PILL_PRIMARY, ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonAnchor } from "@/components/ui/button";
import { RangeBar } from "@/components/admin/reports/range-bar";
import { ReportTabs } from "@/components/admin/reports/report-tabs";
import { SectionSkeleton } from "@/components/admin/reports/skeletons";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { reportHref } from "@/lib/admin/reports/href";
import { REPORT_PANEL_ID, reportTabId } from "@/lib/admin/reports/tab-ids";
import { parseReportWindow, REPORT_TABS, TAB_LABELS } from "@/lib/admin/reports/window";

import CompaniesTab from "./_tabs/companies";
import InternsTab from "./_tabs/interns";
import OverviewTab from "./_tabs/overview";
import PerformanceTab from "./_tabs/performance";
import TopTiles from "./_tabs/top-tiles";
import TransactionsTab from "./_tabs/transactions";

export const metadata: Metadata = { title: "Reports" };

const SUBTITLE: Record<(typeof REPORT_TABS)[number], string> = {
  overview: "How the platform is growing: signups, what employers ask for, and where people drop off.",
  interns: "Every intern: who got hired, where they live, what they know and how far they got.",
  companies: "Companies, their hires, and where every offer stands.",
  performance: "How well offers turn into hires, and how fast.",
  transactions: "Money in and out: what was received, what is due, what went to interns, refunds, in rupees and dollars.",
};

/**
 * The Reports page, as the old report had it: five totals above five tabs (Overview, Interns, Companies, Performance,
 * Transactions) over one shared period (the old presets, Today / This week / This month, or custom dates), and one
 * Export for the whole report. Tab and period live in
 * the URL (`?tab=interns&range=week`), so a link or a refresh lands in the same place. Each tab
 * is a server component whose sections stream behind their own Suspense boundary, so one slow
 * query never blocks the rest. Permission is the same `reports:read` gate as before
 * (proxy: /admin/reports); nothing here is cached, so a refund shows on the next load.
 */
export default async function AdminReportsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const now = new Date();
  const window = parseReportWindow(params, now);
  const tab = window.tab;
  const props = { window, params, now };
  // The period on screen (and a `tab`, which makes the routes read it as this page's window) goes to the downloads, never the tab's filters.
  const periodQuery = new URLSearchParams({ tab, ...(window.kind === "custom" ? { from: params.from ?? "", to: params.to ?? "" } : window.param) }).toString();
  // A new period or tab shows its own skeleton instead of holding the old content.
  const boundary = `${tab}|${window.kind}|${params.period ?? ""}|${params.from ?? ""}|${params.to ?? ""}`;

  return (
    <div className="space-y-5 lg:space-y-6" data-rp="page">
      <AdminPageHeader
        title="Reports"
        subtitle={SUBTITLE[tab]}
        className="!mb-0 lg:!mb-0"
        action={
          <>
            <ButtonAnchor href={`/api/admin/reports/export?${periodQuery}`} variant="primary" size="sm" className={ADMIN_PILL_PRIMARY}>
              <Download className="size-4" aria-hidden />
              Export
            </ButtonAnchor>
            <ButtonAnchor href={`/api/admin/reports/analytics?${periodQuery}&download=1`} variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Export JSON
            </ButtonAnchor>
          </>
        }
      />
      <RangeBar window={window} params={params} resetKeys={RESET[tab]} />
      <Suspense key={boundary} fallback={<SectionSkeleton label="Loading the totals" strip />}>
        <TopTiles {...props} />
      </Suspense>
      <ReportTabs
        active={tab}
        // Switching tab keeps the period but not the other tabs' filters and page numbers.
        items={REPORT_TABS.map((key) => ({
          key,
          label: TAB_LABELS[key],
          href: reportHref({ tab: key, range: params.range, period: params.period, from: params.from, to: params.to }, {}),
        }))}
      />
      <div role="tabpanel" id={REPORT_PANEL_ID} aria-labelledby={reportTabId(tab)} tabIndex={-1} className="space-y-5 outline-none lg:space-y-6">
        <Suspense key={boundary} fallback={<SectionSkeleton label={`Loading ${TAB_LABELS[tab]}`} strip />}>
          {tab === "overview" ? (
            <OverviewTab {...props} />
          ) : tab === "interns" ? (
            <InternsTab {...props} />
          ) : tab === "companies" ? (
            <CompaniesTab {...props} />
          ) : tab === "performance" ? (
            <PerformanceTab {...props} />
          ) : (
            <TransactionsTab {...props} />
          )}
        </Suspense>
      </div>
    </div>
  );
}

/** Query keys each tab owns for its tables (page numbers), dropped when the period changes. */
const RESET: Record<(typeof REPORT_TABS)[number], string[]> = {
  overview: [],
  interns: ["ipage", "hp"],
  companies: ["cpage", "tpage"],
  performance: [],
  transactions: ["rows"],
};
