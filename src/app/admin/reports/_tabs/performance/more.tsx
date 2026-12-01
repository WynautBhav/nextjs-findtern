import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { ChartCard } from "@/components/admin/reports/chart-card";
import { SimpleTable } from "@/components/admin/reports/simple-table";

import { analyticsOrNull, AnalyticsError } from "../analytics-section";
import type { TabProps } from "../types";

const rate = (v: number | null, suffix = "%") => (v == null ? "-" : `${v}${suffix}`);

function Ratio({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-[0.8125rem] leading-snug text-text-subtle">{label}</dt>
      <dd className="nums mt-0.5 text-2xl font-semibold tracking-[-0.02em] text-foreground">{value}</dd>
      {note ? <dd className="text-xs text-text-subtle">{note}</dd> : null}
    </div>
  );
}

/** New-only, after the old Performance sections: employer behaviour, the rates, and offers and hires by month. */
export default async function PerformanceMore({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the performance details" />;
  return (
    <div className="space-y-5 lg:space-y-6" data-rp="performance-more">
      <div className="grid gap-[var(--admin-gap)] xl:grid-cols-2">
        <Panel>
          <PanelHeader title="Employer behaviour" description="Active: posted a project or sent an offer in the period. Repeat: paid two or more orders." />
          <PanelBody>
            <dl className="grid grid-cols-3 gap-4">
              <Ratio label="Active employers" value={rate(a.rates.activeEmployerRate)} note={`${a.totals.activeEmployers} companies`} />
              <Ratio label="Repeat employers" value={rate(a.rates.repeatEmployerRate)} note={`${a.totals.repeatEmployers} of the active`} />
              <Ratio label="Active projects" value={rate(a.rates.activeProjectRate)} note={`${a.totals.activeProjects} of ${a.totals.projects}`} />
            </dl>
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Rates" description="Within the selected period." />
          <dl className="mt-2 divide-y divide-[color:var(--admin-rule)] px-[var(--admin-pad-panel)] pb-2 text-sm">
            {[
              ["Offer success", rate(a.rates.successRate)],
              ["Placement", rate(a.rates.placementRate)],
              ["Interview", rate(a.rates.interviewRate)],
              ["Profile completion", rate(a.rates.profileCompletionRate)],
              ["Offer → hire per intern", rate(a.rates.applicationSuccessRate)],
              ["Offers per signup", rate(a.rates.avgAppsPerUser, "")],
              ["Projects per company", rate(a.rates.projectsPerCompany, "")],
              ["Hires per company", rate(a.rates.hiresPerCompany, "")],
              ["Signup growth", a.rates.monthlyGrowth == null ? "-" : `${a.rates.monthlyGrowth}%`],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-text-subtle">{k}</dt>
                <dd className="nums text-right font-semibold text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>

      <div>
        <ChartCard
          views={[
            {
              key: "perf",
              tab: "Offers and hires",
              title: "Are offers turning into hires?",
              note: "Offers sent and hires per month in the period. Success is hires divided by offers.",
              unit: "Count per month",
              format: "count",
              series: [
                { label: "Offers", tone: "current", points: a.trend.map((t) => ({ x: t.month, y: t.proposals })) },
                { label: "Hires", tone: "previous", points: a.trend.map((t) => ({ x: t.month, y: t.hires })) },
              ],
            },
            {
              key: "growth",
              tab: "Interns and companies",
              title: "Is the platform growing?",
              note: "New interns (profile started) and new companies per month in the period.",
              unit: "Count per month",
              format: "count",
              series: [
                { label: "New interns", tone: "current", points: a.trend.map((t) => ({ x: t.month, y: t.interns })) },
                { label: "New companies", tone: "previous", points: a.trend.map((t) => ({ x: t.month, y: t.companies })) },
              ],
            },
          ]}
        />
        <details className="group mt-2 overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel)] shadow-[var(--admin-shadow)]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-[var(--admin-pad-panel)] py-3 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            Month by month figures
            <span aria-hidden className="text-text-subtle group-open:rotate-180">{"▾"}</span>
          </summary>
          <SimpleTable
            minWidth="lg:min-w-[32rem]"
            head={["Month", "Offers", "Hires", "Success", "Interview rate", "New interns", "New companies"]}
            right={[1, 2, 3, 4, 5, 6]}
            rows={a.trend.map((t) => [t.month, String(t.proposals), String(t.hires), `${t.successRate}%`, `${t.interviewRate}%`, String(t.interns), String(t.companies)])}
            empty={{ title: "No months to show", body: "There is no activity between these dates. Choose a wider period to see more." }}
          />
        </details>
      </div>
    </div>
  );
}
