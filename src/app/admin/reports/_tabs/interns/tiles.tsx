import { StatStrip } from "@/components/admin/reports/stat-strip";
import { formatNumber } from "@/lib/format";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

/** The old Interns tab's four tiles. Internship + full-time hired add up to the hires; a PPO is a full-time hire. */
export default async function InternTiles({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the intern figures" />;
  const t = a.totals;
  const label = windowWord(w);
  return (
    <StatStrip
      label="Intern tiles"
      stats={[
        { label: "Total interns", value: formatNumber(t.signups), note: `${formatNumber(t.activeUsers)} active (complete profile), signed up ${label}` },
        { label: "Avg proposals per intern", value: String(a.rates.avgAppsPerUser), note: `${formatNumber(t.proposals)} offers sent ${label}` },
        { label: "Internship hired", value: formatNumber(t.internshipHires), note: `hired ${label}` },
        { label: "Full-time hired", value: formatNumber(t.fullTimeHires), note: t.ppoHires ? `${formatNumber(t.ppoHires)} of them by PPO (full-time after an internship)` : "PPO counts as full-time", accent: true },
      ]}
    />
  );
}
