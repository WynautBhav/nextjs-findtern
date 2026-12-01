import { RankCard } from "@/components/admin/reports/rank-card";

import { analyticsOrNull, AnalyticsError } from "../analytics-section";
import type { TabProps } from "../types";

/** Application Status: where every offer ever sent stands now, whatever the period. Hired is a paid hire, as everywhere else. */
export default async function ApplicationStatus({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the application status" />;
  return (
    <RankCard
      title="Application status"
      description="Current proposal distribution: every offer ever sent, not limited to the period. Accepted offers still being paid for are apart from Hired."
      empty="No offer has been sent yet."
      groups={[{ title: "Offer status", rows: a.applicationStatus.map((x) => ({ label: x.name, value: x.value })) }]}
    />
  );
}
