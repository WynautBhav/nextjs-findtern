import { StatStrip } from "@/components/admin/reports/stat-strip";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

/** The old Performance tab's four tiles. */
export default async function PerformanceTiles({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the performance figures" />;
  const r = a.rates;
  const label = windowWord(w);
  return (
    <StatStrip
      label="Performance tiles"
      stats={[
        { label: "Success rate", value: `${r.successRate}%`, note: `${a.totals.hires} hires from ${a.totals.proposals} offers sent ${label}`, accent: true },
        { label: "Avg hire time", value: r.avgHireTimeDays == null ? "-" : `${r.avgHireTimeDays} days`, note: "From offer sent to the employer's payment" },
        { label: "Interview rate", value: `${Math.max(0, Math.min(100, r.interviewRate))}%`, note: "Interns interviewed, against interns who got an offer" },
        { label: "App success", value: `${r.applicationSuccessRate}%`, note: "Hires, against interns who got an offer" },
      ]}
    />
  );
}
