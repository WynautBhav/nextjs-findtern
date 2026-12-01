import { RankCard } from "@/components/admin/reports/rank-card";
import { formatMoney } from "@/lib/format";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

/** Top Skills in Demand: projects posted in the period asking for each skill. */
export async function TopSkills({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the skills in demand" />;
  return (
    <RankCard
      title="Top skills in demand"
      description={`Most requested: projects posted ${windowWord(w)}, by skill.`}
      empty="No project in this period lists a skill."
      groups={[{ title: "Projects asking", rows: a.skillDemand.map((x) => ({ label: x.skill, value: x.count })) }]}
    />
  );
}

/** Highest Paying Skills: average monthly offer in rupees (dollar offers at the business rate), by skill. */
export async function PayingSkills({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the highest paying skills" />;
  return (
    <RankCard
      title="Highest paying skills"
      description={`By average monthly pay: internship offers sent ${windowWord(w)}.`}
      empty="No internship offer with a monthly amount in this period."
      groups={[{ title: "Average monthly offer", rows: a.highestPayingSkills.map((x) => ({ label: x.skill, value: x.avgMonthlyMinor, display: formatMoney(x.avgMonthlyMinor, "INR") })) }]}
    />
  );
}

/** Region Demand: projects posted in the period by state, or city when there is no state. */
export async function RegionDemand({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the region demand" />;
  return (
    <RankCard
      title="Region demand"
      description={`By location: projects posted ${windowWord(w)}.`}
      empty="No project was posted in this period."
      groups={[{ title: "Projects by region", rows: a.regionDemand.map((x) => ({ label: x.region, value: x.count })) }]}
    />
  );
}
