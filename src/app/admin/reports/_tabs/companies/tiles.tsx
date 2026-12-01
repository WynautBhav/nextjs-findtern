import { StatStrip } from "@/components/admin/reports/stat-strip";
import { formatNumber } from "@/lib/format";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

/** The old Companies tab's three tiles. */
export default async function CompanyTiles({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the company figures" />;
  const t = a.totals;
  const label = windowWord(w);
  return (
    <StatStrip
      label="Company tiles"
      stats={[
        { label: "Total companies", value: formatNumber(t.totalCompanies), note: `+${formatNumber(t.companies)} new ${label}` },
        { label: "Active projects", value: formatNumber(t.activeProjects), note: `${formatNumber(t.projects)} posted ${label}` },
        { label: "Completed hires", value: formatNumber(t.hires), note: `${a.rates.hiresPerCompany} per new company`, accent: true },
      ]}
    />
  );
}
