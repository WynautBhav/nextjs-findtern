import { StatStrip } from "@/components/admin/reports/stat-strip";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { formatNumber } from "@/lib/format";

import { analyticsOrNull, windowWord } from "./analytics-section";
import type { TabProps } from "./types";

const money = (m: Money) => formatMoneyTotal(m, "split");

/** The five tiles above the tabs, as the old report had them. Revenue says who paid: employers, interns, colleges. */
export default async function TopTiles({ window: w }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return null; // each tab section shows the load error in its own place
  const t = a.totals;
  const label = windowWord(w);
  return (
    <StatStrip
      label="Totals"
      stats={[
        { label: "Total interns", value: formatNumber(t.signups), note: `${formatNumber(t.activeUsers)} active (complete profile), signed up ${label}` },
        { label: "Companies", value: formatNumber(t.totalCompanies), note: `+${formatNumber(t.companies)} new ${label}` },
        { label: "Active projects", value: formatNumber(t.activeProjects), note: `+${formatNumber(t.projects)} new ${label}` },
        { label: "Completed hires", value: formatNumber(t.hires), note: `Total placements ${label}`, accent: true },
        { label: "Revenue", value: money(t.revenue), note: `Employer ${money(t.revenueEmployers)} · Intern ${money(t.revenueInterns)} · College ${money(t.revenueColleges)}` },
      ]}
    />
  );
}
