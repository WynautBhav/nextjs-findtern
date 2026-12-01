import { Panel, PanelHeader } from "@/components/admin/panel";
import { RankCard } from "@/components/admin/reports/rank-card";
import { SimpleTable } from "@/components/admin/reports/simple-table";
import { demandSupplyGap, SHORT_BELOW, SURPLUS_FROM } from "@/lib/admin/reports/employers";
import { loadSkillDemand } from "@/lib/admin/reports/employers-load";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";


const VERDICT = { short: "Short of interns", balanced: "Balanced", surplus: "Plenty of interns" } as const;
const TONE = { short: "bg-red-500/12 text-red-800 dark:text-red-300", balanced: "bg-[color:var(--admin-panel-2)] text-foreground", surplus: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300" } as const;

/** What employers ask for in live projects, and how many interns have it. */
export default async function Skills() {
  const d = await loadSkillDemand();
  const gap = demandSupplyGap(d.live, d.supply);

  return (
    <div className="space-y-5 lg:space-y-6" data-rp="employers-skills">
      <RankCard
        title="Skills employers ask for"
        description="How many live projects list each skill (top 20). Skills asked for in the period are on the Overview tab."
        empty="No project lists a skill yet."
        groups={[{ title: "In live projects now", rows: d.live.map((r) => ({ label: r.label, value: r.count })) }]}
      />
      <Panel>
        <PanelHeader
          title="Demand against supply"
          description={`For each skill in live projects: interns who list it, per project asking. Under ${SHORT_BELOW} is short, ${SURPLUS_FROM} or more is plenty. Scarcest first.`}
        />
        <SimpleTable
          caption="Skill demand against intern supply"
          head={["Skill", "Live projects asking", "Interns with it", "Interns per project", "Reading"]}
          right={[1, 2, 3]}
          rows={gap.map((r) => [
            r.skill,
            formatNumber(r.demand),
            formatNumber(r.supply),
            r.perProject === null ? "none" : String(r.perProject),
            <span key="v" className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[r.verdict])}>{VERDICT[r.verdict]}</span>,
          ])}
          empty={{ title: "No live demand", body: "No published project lists a skill right now." }}
        />
      </Panel>
    </div>
  );
}
