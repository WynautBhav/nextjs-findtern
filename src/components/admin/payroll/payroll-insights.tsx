import { CircleAlert, Clock, Info, type LucideIcon } from "lucide-react";

import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { SlaBreakdown } from "@/components/admin/payroll/sla-breakdown";
import type { PayrollAlert, PayrollCurrency, PayrollOverview, SlaStatus } from "@/lib/admin/payroll/contract";
import { payrollInsightNumbers, slaDecided, slaMonths, type SlaMonthRow } from "@/lib/admin/payroll/insights";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const n = (x: number) => x.toLocaleString("en-IN");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-05" → "5 Dec", read off the string so no timezone can move the day. */
const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""}`;
/** Whole units, as the other finance screens show money on a dashboard. */
const whole = (minor: number, cur: PayrollCurrency) => formatMoney(Math.round(minor / 100) * 100, cur, { zeroLabel: false });

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/* ------------------------------------------------------------------ summary strip */

function Tile({ label, className, children, sub }: { label: string; className?: string; children: React.ReactNode; sub: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 bg-[color:var(--admin-panel)] px-4 py-3.5", className)}>
      <dt className="text-sm text-text-subtle">{label}</dt>
      <dd className="nums text-2xl font-semibold leading-tight tracking-[-0.02em] tabular-nums text-foreground">{children}</dd>
      <dd className="truncate text-xs text-text-subtle">{sub}</dd>
    </div>
  );
}

function BillingFigure({ minor }: { minor: Record<PayrollCurrency, number> }) {
  const used = (["INR", "USD"] as const).filter((c) => minor[c] > 0);
  if (used.length === 0) return <>{whole(0, "INR")}</>;
  return (
    <span className="flex flex-col text-xl leading-snug">
      {used.map((c) => (
        <span key={c} className="whitespace-nowrap">
          {whole(minor[c], c)}
        </span>
      ))}
    </span>
  );
}

function SummaryStrip({ x }: { x: ReturnType<typeof payrollInsightNumbers> }) {
  const alarm = (count: number) => (count > 0 ? "text-danger" : undefined);
  const of = `of ${n(x.activeCount)} ${x.activeCount === 1 ? "payroll" : "payrolls"}`;
  return (
    <section aria-label="Payroll summary">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-admin-card)] border border-[color:var(--admin-panel-edge)] bg-[color:var(--admin-rule)] lg:grid-cols-5">
        <Tile label="Active payrolls" sub={`${n(x.pastCount)} past`}>
          {n(x.activeCount)}
        </Tile>
        <Tile label="Monthly billing" sub="Active, per currency">
          <BillingFigure minor={x.billingMinor} />
        </Tile>
        <Tile label="Employer transfers overdue" sub={of}>
          <span className={alarm(x.employerOverdue)}>{n(x.employerOverdue)}</span>
        </Tile>
        <Tile label="Candidate payouts overdue" sub={of}>
          <span className={alarm(x.candidateOverdue)}>{n(x.candidateOverdue)}</span>
        </Tile>
        <Tile label="Timesheet SLA" sub="On time or early" className="col-span-2 lg:col-span-1">
          {x.slaOnTimePct === null ? <span className="text-text-subtle" aria-label="No timesheets decided yet">–</span> : `${x.slaOnTimePct}%`}
        </Tile>
      </dl>
    </section>
  );
}

/* ------------------------------------------------------------------ alerts */

const TONE: Record<PayrollAlert["tone"], { icon: LucideIcon; ink: string; word: string }> = {
  danger: { icon: CircleAlert, ink: "text-danger", word: "Overdue" },
  warning: { icon: Clock, ink: "text-warning", word: "Due soon" },
  info: { icon: Info, ink: "text-info", word: "Heads up" },
};

function AlertRow({ a }: { a: PayrollAlert }) {
  const t = TONE[a.tone];
  const Icon = t.icon;
  return (
    <li className="flex items-start gap-3 py-2.5">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", t.ink)} />
      <p className="min-w-0 flex-1 text-sm leading-snug text-foreground">
        <span className="sr-only">{t.word}: </span>
        {a.message}
      </p>
      <time dateTime={a.dueOn} className="nums shrink-0 text-sm tabular-nums text-text-subtle">
        {day(a.dueOn)}
      </time>
    </li>
  );
}

const LIST = "divide-y divide-[color:var(--admin-rule)]";
const SHOWN = 5;

function Alerts({ alerts }: { alerts: PayrollAlert[] }) {
  const head = alerts.slice(0, SHOWN);
  const rest = alerts.slice(SHOWN);
  return (
    <Panel role="status" aria-labelledby="payroll-due-soon" className={alerts.length === 0 ? "pb-4" : undefined}>
      <PanelHeader
        title={<span id="payroll-due-soon">Due soon and overdue</span>}
        description={alerts.length === 0 ? "Nothing overdue or due in the next 3 days" : undefined}
        action={alerts.length > 0 ? <span className="nums text-sm tabular-nums text-text-subtle">{n(alerts.length)}</span> : undefined}
      />
      {alerts.length > 0 ? (
        <PanelBody className="pt-1">
          <ul className={LIST}>
            {head.map((a) => (
              <AlertRow key={a.key} a={a} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <details className="group">
              <summary className={cn("mt-1 flex w-fit cursor-pointer list-none items-center rounded-md py-1.5 text-sm font-medium text-foreground underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden", FOCUS)}>
                <span className="group-open:hidden">Show all ({n(alerts.length)})</span>
                <span className="hidden group-open:inline">Show fewer</span>
              </summary>
              <ul className={cn(LIST, "border-t border-[color:var(--admin-rule)]")}>
                {rest.map((a) => (
                  <AlertRow key={a.key} a={a} />
                ))}
              </ul>
            </details>
          ) : null}
        </PanelBody>
      ) : null}
    </Panel>
  );
}

/* ------------------------------------------------------------------ timesheet SLA */

const STATUSES: SlaStatus[] = ["early", "on_time", "delayed", "missed", "pending"];

function SlaBlock({ overview, x }: { overview: PayrollOverview; x: ReturnType<typeof payrollInsightNumbers> }) {
  // The rows behind every segment come from the same months as the counts (`slaMonths`), so a click lists exactly the number shown.
  const rowsFor = (scope: "active" | "past") => Object.fromEntries(STATUSES.map((st) => [st, slaMonths(overview, scope, st)])) as Record<SlaStatus, SlaMonthRow[]>;
  return (
    <Panel aria-labelledby="payroll-sla">
      <PanelHeader title={<span id="payroll-sla">Timesheet SLA</span>} description="Months by when the timesheet came in" />
      <PanelBody className="grid gap-6 pt-3 lg:grid-cols-2 lg:gap-10">
        <SlaBreakdown
          sla={x.sla}
          decided={{ active: slaDecided(x.sla.active), past: slaDecided(x.sla.past) }}
          rows={{ active: rowsFor("active"), past: rowsFor("past") }}
        />
      </PanelBody>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */

export function PayrollInsights({ overview }: { overview: PayrollOverview }) {
  const x = payrollInsightNumbers(overview);
  return (
    <div className="flex flex-col gap-[var(--admin-gap)]">
      <SummaryStrip x={x} />
      <Alerts alerts={overview.alerts} />
      <SlaBlock overview={overview} x={x} />
    </div>
  );
}
