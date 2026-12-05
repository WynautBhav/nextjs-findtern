"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Banknote } from "lucide-react";

import { FILTER_SELECT } from "@/components/admin/filter-controls";
import { SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { HeatGuide } from "@/components/admin/heat/heat-guide";
import { HeatMark } from "@/components/admin/heat/heat-mark";
import { PAYROLL_HEAT_GUIDE, payrollHeat } from "@/lib/admin/payroll/heat";
import { AdminEmpty, Panel } from "@/components/admin/panel";
import { PayrollFormDialog } from "@/components/admin/payroll/payroll-form-dialog";
import { PayrollMonthsDrawer } from "@/components/admin/payroll/payroll-months-drawer";
import { TenureBar } from "@/components/admin/payroll/tenure-bar";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import type { LegStatus, PayrollDto } from "@/lib/admin/payroll/contract";
import {
  anyFilter,
  DEFAULT_SORT,
  FACET_VALUES,
  filterPayrolls,
  legView,
  NO_PAYROLL_FILTERS,
  payrollEmployers,
  payrollFacets,
  payrollSortValues,
  type FacetKey,
  type LegKey,
  type PayrollFilters,
} from "@/lib/admin/payroll/list-filters";
import type { SortKey } from "@/lib/admin/finance/multi-sort";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const LEG_TONE: Record<LegStatus, StatusTone> = { paid: "success", pending: "neutral", overdue: "danger" };
const NONE = (
  <span className="text-text-subtle">
    <span aria-hidden>—</span>
    <span className="sr-only">None</span>
  </span>
);

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
function ordinal(n: number): string {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}
const feePct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;
const monthLabel = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const monthName = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
const money = (p: PayrollDto, minor: number) => formatMoney(minor, p.currency, { zeroLabel: false });

/** The leg's words as plain text (the CSV and the badge share them). */
function legText(p: PayrollDto, today: string, leg: LegKey) {
  const v = legView(p, today, leg);
  if (!v) return null;
  const emp = leg === "employer";
  const doneOn = emp ? v.month.employerReceivedOn : v.month.candidatePaidOn;
  const label = v.status === "paid" ? (emp ? "Received" : "Paid") : v.status === "overdue" ? "Overdue" : "Pending";
  const line = v.overdue ? `${monthName(v.month.month)} overdue` : doneOn ? formatDate(doneOn) : emp ? "Not received yet" : "Not paid yet";
  return { v, label, line, due: `Due ${ordinal(emp ? p.employerTransferDay : p.candidatePayoutDay)} monthly` };
}

function Leg({ p, today, leg }: { p: PayrollDto; today: string; leg: LegKey }) {
  const t = legText(p, today, leg);
  if (!t) return NONE;
  return (
    <div className="min-w-0">
      <StatusBadge tone={LEG_TONE[t.v.status]} label={t.label} />
      <p className="nums mt-1.5 text-sm text-foreground">{t.line}</p>
      <p className="nums text-xs text-text-subtle">{t.due}</p>
    </div>
  );
}

function lastPaidText(p: PayrollDto) {
  const last = p.lastSalaryPaid;
  return last ? { amount: money(p, last.amountMinor), when: last.paidOn ? formatDate(last.paidOn) : monthLabel(last.month) } : null;
}

type Pill = { value: string; label: string };
const GROUPS: { key: FacetKey; label: string; legs?: boolean; options: Pill[] }[] = [
  { key: "employerLeg", label: "Employer → us", legs: true, options: [{ value: "paid", label: "Received" }, { value: "pending", label: "Pending" }, { value: "overdue", label: "Overdue" }] },
  { key: "candidateLeg", label: "Us → candidate", legs: true, options: [{ value: "paid", label: "Paid" }, { value: "pending", label: "Pending" }, { value: "overdue", label: "Overdue" }] },
  { key: "currency", label: "Currency", options: FACET_VALUES.currency.map((c) => ({ value: c, label: c })) },
  { key: "tenure", label: "Tenure", options: [{ value: "1", label: "Year 1" }, { value: "2", label: "Year 2" }, { value: "3+", label: "Year 3+" }] },
];

/**
 * Active or past payroll on the shared SmartTable (search, multi-column sort, Columns, CSV, paging), with the Employers tabs'
 * filter pills on top. Past rows are read-only: the dialog there only offers Reactivate, and the months drawer opens read-only.
 */
export function PayrollList({ payrolls, mode, canWrite, today }: { payrolls: PayrollDto[]; mode: "active" | "past"; canWrite: boolean; today: string }) {
  if (payrolls.length === 0) {
    return (
      <Panel>
        <AdminEmpty
          icon={Banknote}
          title={mode === "active" ? "No active payroll yet" : "No past payroll"}
          body={mode === "active" ? "Create one to track a hire abroad month by month." : "Ended payrolls are kept here, read-only."}
        />
      </Panel>
    );
  }
  return <PayrollTable payrolls={payrolls} mode={mode} canWrite={canWrite} today={today} />;
}

function PayrollTable({ payrolls, mode, canWrite, today }: { payrolls: PayrollDto[]; mode: "active" | "past"; canWrite: boolean; today: string }) {
  const active = mode === "active";
  const [f, setF] = useState<PayrollFilters>(NO_PAYROLL_FILTERS);
  const shown = useMemo(() => filterPayrolls(payrolls, f, today), [payrolls, f, today]);
  const facets = useMemo(() => payrollFacets(payrolls, f, today), [payrolls, f, today]);
  const employers = useMemo(() => payrollEmployers(payrolls), [payrolls]);
  const sortValue = useMemo(() => payrollSortValues(today), [today]);
  const pick = (key: keyof PayrollFilters, value: string) => setF((prev) => ({ ...prev, [key]: value }) as PayrollFilters);

  const columns = useMemo<SmartColumn<PayrollDto>[]>(() => {
    const cols: SmartColumn<PayrollDto>[] = [
      // Heat (owner, 5 Dec 2026): which payroll needs an admin first, the shared Hot / Warm / Calm scale. Active only.
      ...(active
        ? [{
            key: "heat",
            header: "Heat",
            sortValue: sortValue.heat,
            csv: (p: PayrollDto) => { const h = payrollHeat(p, today); return h ? `${h.level} ${h.score}: ${h.why}` : ""; },
            cell: (p: PayrollDto) => { const h = payrollHeat(p, today); return h ? <HeatMark heat={h} id={p.id} compact /> : <span className="text-text-subtle">—</span>; },
          } satisfies SmartColumn<PayrollDto>]
        : []),
      // Employer, candidate and email each in their own column (owner, 5 Dec 2026), each sortable and in the CSV.
      { key: "employer", header: "Employer", fixed: true, sortValue: sortValue.employer, csv: (p) => p.employerName, cell: (p) => <Link href={`/admin/companies/${encodeURIComponent(p.employerId)}?tab=payments`} className={cn("block max-w-[8rem] truncate font-medium underline-offset-2 hover:underline", FOCUS)} title={p.employerName}>{p.employerName}</Link> },
      { key: "candidate", header: "Candidate", sortValue: sortValue.candidate, csv: (p) => p.candidateName, cell: (p) => <Link href={`/admin/interns/${encodeURIComponent(p.candidateId)}`} className={cn("block max-w-[8rem] truncate underline-offset-2 hover:underline", FOCUS)} title={p.candidateName}>{p.candidateName}</Link> },
      {
        key: "email",
        header: "Email",
        sortValue: (p) => p.candidateEmail.toLowerCase(),
        csv: (p) => p.candidateEmail,
        cell: (p) => (
          <a href={`mailto:${p.candidateEmail}`} className="block max-w-[8rem] truncate text-text-subtle hover:text-foreground hover:underline" title={p.candidateEmail}>
            {p.candidateEmail}
          </a>
        ),
      },
      {
        key: "ctc",
        header: "Annual CTC",
        numeric: true,
        sortValue: sortValue.ctc,
        csv: (p) => `${p.currency} ${money(p, p.annualCtcMinor)}`,
        cell: (p) => (
          <span className="nums block whitespace-nowrap">
            <span className="font-medium">{money(p, p.annualCtcMinor)}</span>
            <span className="block text-xs text-text-subtle">fee {feePct(p.feeBps)}</span>
          </span>
        ),
      },
      { key: "fee", header: "Fee", numeric: true, defaultHidden: true, sortValue: sortValue.fee, csv: (p) => feePct(p.feeBps), cell: (p) => feePct(p.feeBps) },
      {
        key: "lastPaid",
        header: "Last paid",
        sortValue: sortValue.lastPaid,
        csv: (p) => { const l = lastPaidText(p); return l ? `${l.amount}, ${l.when}` : "None yet"; },
        cell: (p) => {
          const l = lastPaidText(p);
          return l ? (
            <span className="nums block whitespace-nowrap">
              {l.amount}
              <span className="block text-xs text-text-subtle">{l.when}</span>
            </span>
          ) : (
            <span className="text-text-subtle">None yet</span>
          );
        },
      },
    ];
    if (active) {
      for (const [key, leg, header] of [["employerLeg", "employer", "Employer → us"], ["candidateLeg", "candidate", "Us → candidate"]] as const) {
        cols.push({
          key,
          header,
          sortValue: sortValue[key],
          csv: (p) => { const t = legText(p, today, leg); return t ? `${t.label}, ${t.line}, ${t.due}` : "None yet"; },
          cell: (p) => <Leg p={p} today={today} leg={leg} />,
        });
      }
    }
    cols.push({
      key: "tenure",
      header: "Tenure",
      sortValue: sortValue.tenure,
      csv: (p) => `Year ${p.tenure.year}, ${p.tenure.totalMonths} months`,
      cell: (p) => <TenureBar tenure={p.tenure} ended={!active} />,
    });
    cols.push({ key: "start", header: "Start", defaultHidden: true, sortValue: sortValue.start, csv: (p) => p.startDate, cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.startDate)}</span> });
    if (!active) {
      cols.push({
        key: "ended",
        header: "Ended",
        sortValue: sortValue.ended,
        csv: (p) => `${p.deactivatedAt ? formatDate(p.deactivatedAt) : ""}${p.deactivatedReason ? `, ${p.deactivatedReason}` : ""}`,
        cell: (p) => (
          <span className="block min-w-[10rem] max-w-[16rem]">
            <span className="nums block font-medium whitespace-nowrap">{p.deactivatedAt ? formatDate(p.deactivatedAt) : NONE}</span>
            <span className="line-clamp-2 text-xs text-text-subtle">{p.deactivatedReason || "No reason given"}</span>
          </span>
        ),
      });
    }
    // The actions are fixed and neither sort nor export.
    cols.push({
      key: "actions",
      header: "Actions",
      fixed: true,
      cell: (p) => (
        <span className="flex flex-col items-end gap-2">
          {canWrite ? <PayrollFormDialog mode="edit" payroll={p} /> : null}
          <PayrollMonthsDrawer payroll={p} canWrite={canWrite && active} today={today} />
        </span>
      ),
    });
    return cols;
  }, [active, canWrite, sortValue, today]);

  const groups = GROUPS.filter((g) => active || !g.legs);
  return (
    <SmartTable
      caption={active ? "Active payroll" : "Past payroll"}
      columns={columns}
      rows={shown}
      rowKey={(p) => p.id}
      storageKey={`payroll-${mode}`}
      initialSort={DEFAULT_SORT[mode] as unknown as SortKey[]}
      pageSize={10}
      exportName={`payroll-${mode}`}
      searchText={(p) => `${p.employerName} ${p.candidateName} ${p.candidateEmail}`}
      searchPlaceholder="Search employer, candidate, email"
      empty="No payroll matches."
      toolbar={
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
          {active ? <HeatGuide guide={PAYROLL_HEAT_GUIDE} /> : null}
          {groups.map((g) => {
            const pill = (value: string, label: string) => (
              <button
                key={value || "all"}
                type="button"
                aria-pressed={f[g.key] === value}
                onClick={() => pick(g.key, value)}
                className={cn("min-h-8 rounded px-3 whitespace-nowrap transition-colors motion-reduce:transition-none touch:min-h-11", FOCUS, f[g.key] === value ? "bg-[color:var(--admin-panel-2)] font-medium text-foreground" : "text-text-subtle hover:text-foreground")}
              >
                {label}
                <span className="nums ml-1.5 text-xs text-text-subtle">{facets[g.key][value || "all"]}</span>
              </button>
            );
            return (
              <div key={g.key} role="group" aria-label={g.label} className="inline-flex max-w-full flex-wrap items-center rounded-md border border-[color:var(--admin-rule)] p-0.5 text-sm">
                <span className="px-2 text-xs text-text-subtle">{g.label}</span>
                {pill("", "All")}
                {g.options.map((o) => pill(o.value, o.label))}
              </div>
            );
          })}
          <label className="inline-flex items-center gap-1.5 text-sm">
            <span className="sr-only">Employer</span>
            <select value={f.employerId} onChange={(e) => pick("employerId", e.target.value)} className={FILTER_SELECT}>
              <option value="">All employers</option>
              {employers.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          {anyFilter(f) ? (
            <button type="button" onClick={() => setF(NO_PAYROLL_FILTERS)} className={cn("min-h-8 rounded px-2 text-sm text-text-subtle underline-offset-4 hover:text-foreground hover:underline touch:min-h-11", FOCUS)}>
              Clear filters
            </button>
          ) : null}
        </div>
      }
    />
  );
}
