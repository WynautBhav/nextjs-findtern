import { IdentityCell } from "@/components/admin/data-table";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { SimpleTable } from "@/components/admin/reports/simple-table";
import { StatusBadge } from "@/components/admin/status-badge";

import { analyticsOrNull, AnalyticsError } from "../analytics-section";
import type { TabProps } from "../types";

/** Top candidates (new-only): by hires, then interviews, then offers received, all time. */
export default async function TopCandidates({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the top candidates" />;
  return (
    <Panel data-rp="interns-top">
      <PanelHeader title="Top candidates" description="By hires, then interviews, then offers received (all time)." />
      <SimpleTable
        minWidth="lg:min-w-[30rem]"
        head={["Candidate", "Offers received", "Interviews", "Placed", "Status"]}
        right={[1, 2, 3]}
        rows={a.topInterns.map((i) => [
          <IdentityCell key="n" name={i.name} id={i.id} href={`/admin/interns/${i.id}`} size="sm" />,
          String(i.applications),
          String(i.interviews),
          String(i.offers),
          <StatusBadge key="s" value={i.status === "placed" ? "hired" : i.status === "interviewing" ? "scheduled" : "sent"} label={i.status[0].toUpperCase() + i.status.slice(1)} />,
        ])}
        empty={{ title: "No candidate activity", body: "Candidates appear here once they apply, interview or receive an offer." }}
      />
    </Panel>
  );
}
