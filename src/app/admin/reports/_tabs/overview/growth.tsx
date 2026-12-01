import { cache } from "react";

import { Panel, PanelHeader } from "@/components/admin/panel";
import { ChartCard } from "@/components/admin/reports/chart-card";
import { SimpleTable } from "@/components/admin/reports/simple-table";
import { StatStrip } from "@/components/admin/reports/stat-strip";
import { fillSeries, growth, statDelta } from "@/lib/admin/reports/growth";
import { loadOverviewCounts, loadOverviewTrend } from "@/lib/admin/reports/overview-load";
import { signupVsPaid } from "@/lib/admin/reports/overview";
import { bucketLabel, trendSpec, type ReportWindow } from "@/lib/admin/reports/window";
import { formatNumber } from "@/lib/format";

import type { TabProps } from "../types";

/** One load of the counts and the trend per request, shared by the chart and the figures below it. */
const countsFor = cache((w: ReportWindow, now: Date) => loadOverviewCounts(w, now));
const trendFor = cache((w: ReportWindow, now: Date) => loadOverviewTrend(trendSpec(w, now)));

const noteOf = (spec: ReturnType<typeof trendSpec>) => `Per ${spec.bucket} in India time${spec.bucket === "week" ? ", weeks start Monday" : ""}.`;

/** Platform Growth Trends (the old report's first chart): new interns and employers per period, and who paid. */
export async function GrowthTrends({ window: w, now }: TabProps) {
  const spec = trendSpec(w, now);
  const trend = await trendFor(w, now);
  const points = (key: "interns" | "employers" | "internPayers" | "employerPayers") => {
    const ys = fillSeries(spec.keys, trend, (r) => r[key]);
    return spec.keys.map((k, i) => ({ x: bucketLabel(k, spec.bucket), y: ys[i] }));
  };
  const note = noteOf(spec);
  return (
    <div data-rp="overview-growth-chart">
      <ChartCard
        views={[
          {
            key: "signups",
            tab: "Signups",
            title: "Platform growth trends",
            note: `New interns and new employers. ${note}`,
            unit: "New signups",
            format: "count",
            series: [
              { label: "New interns", tone: "current", points: points("interns") },
              { label: "New employers", tone: "previous", points: points("employers") },
            ],
          },
          {
            key: "paid",
            tab: "Who paid",
            title: "Who is paying?",
            note: `Interns who paid the activation fee and employers who paid an order. ${note}`,
            unit: "Payers",
            format: "count",
            series: [
              { label: "Interns who paid", tone: "current", points: points("internPayers") },
              { label: "Employers who paid", tone: "previous", points: points("employerPayers") },
            ],
          },
        ]}
      />
    </div>
  );
}

/** Growth figures (new-only, after the old sections): the strip, and today / this week / this month. */
export default async function GrowthFigures({ window: w, now }: TabProps) {
  const c = await countsFor(w, now);
  const label = w.kind === "all" ? "all time" : w.label.toLowerCase();
  const rows: [string, keyof typeof c][] = [
    ["New interns", "internSignups"],
    ["New employers", "employerSignups"],
    ["Interns who paid the activation fee", "internPayers"],
    ["Employers who paid an order", "employerPayers"],
  ];
  const sp = signupVsPaid({ signups: c.internSignups.window, paidInWindow: c.internPayers.window, signedUpAndPaid: 0 });

  return (
    <div className="space-y-5 lg:space-y-6" data-rp="overview-growth">
      <StatStrip
        label="Platform growth"
        stats={[
          { label: "New interns", value: formatNumber(c.internSignups.window), note: `signed up ${label} · ${formatNumber(c.totalInterns)} in all`, accent: true, ...statDelta(c.internSignups.window, c.internSignups.prev) },
          { label: "New employers", value: formatNumber(c.employerSignups.window), note: `joined ${label} · ${formatNumber(c.totalEmployers)} in all`, ...statDelta(c.employerSignups.window, c.employerSignups.prev) },
          { label: "Interns who paid", value: formatNumber(sp.paidInWindow), note: `paid the activation fee ${label} (any signup date; ${formatNumber(sp.signups)} signed up ${label})`, ...statDelta(c.internPayers.window, c.internPayers.prev) },
          { label: "Employers who paid", value: formatNumber(c.employerPayers.window), note: `placed a paid order ${label}`, ...statDelta(c.employerPayers.window, c.employerPayers.prev) },
        ]}
      />

      <Panel>
        <PanelHeader title="Today, this week, this month" description="Always these three, whatever period is picked above (India time, week from Monday)." />
        <SimpleTable
          caption="Growth by day, week and month"
          head={["", "Today", "This week", "This month", `${w.label} vs before`]}
          right={[1, 2, 3, 4]}
          minWidth="lg:min-w-[30rem]"
          maxHeight="max-h-none"
          rows={rows.map(([name, key]) => {
            const p = c[key] as typeof c.internSignups;
            const g = growth(p.window, p.prev);
            return [name, formatNumber(p.today), formatNumber(p.week), formatNumber(p.month), g.kind === "none" ? "-" : `${formatNumber(p.window)} (${g.label})`];
          })}
          empty={{ title: "No data", body: "Nothing to show yet." }}
        />
      </Panel>
    </div>
  );
}
