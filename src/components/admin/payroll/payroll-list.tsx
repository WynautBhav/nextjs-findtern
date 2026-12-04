import { Banknote } from "lucide-react";

import { AdminEmpty, Panel } from "@/components/admin/panel";
import { PayrollFormDialog } from "@/components/admin/payroll/payroll-form-dialog";
import { PayrollMonthsDrawer } from "@/components/admin/payroll/payroll-months-drawer";
import { TenureBar } from "@/components/admin/payroll/tenure-bar";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LegStatus, PayrollDto, PayrollMonthDto } from "@/lib/admin/payroll/contract";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const CELL = "px-3 py-3.5 align-top text-sm text-foreground first:pl-[var(--admin-pad-panel)] last:pr-[var(--admin-pad-panel)]";
const LEG_TONE: Record<LegStatus, StatusTone> = { paid: "success", pending: "neutral", overdue: "danger" };

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
function ordinal(n: number): string {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}
const feePct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;
const monthLabel = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** The month the legs are judged on: this month, else the newest recorded one (months arrive newest first). */
function currentMonth(p: PayrollDto, today: string): PayrollMonthDto | null {
  return p.months.find((m) => m.month === `${today.slice(0, 7)}-01`) ?? p.months[0] ?? null;
}

const monthName = (m: string) => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });

/**
 * One leg of the money. Same rule as the Overdue tiles (`payrollInsightNumbers`): any overdue month, current or earlier, shows
 * Overdue with the oldest such month named; otherwise this month's state.
 */
function Leg({ p, today, leg }: { p: PayrollDto; today: string; leg: "employer" | "candidate" }) {
  const emp = leg === "employer";
  const status = (m: PayrollMonthDto) => (emp ? m.employerStatus : m.candidateStatus);
  const day = emp ? p.employerTransferDay : p.candidatePayoutDay;
  const overdue = [...p.months].reverse().find((m) => status(m) === "overdue"); // months are newest first: the last match is the oldest
  const m = overdue ?? currentMonth(p, today);
  if (!m) return <span className="text-text-subtle">—</span>;
  const st = status(m);
  const doneOn = emp ? m.employerReceivedOn : m.candidatePaidOn;
  const pending = emp ? "Not received yet" : "Not paid yet";
  return (
    <div className="min-w-0 max-lg:flex max-lg:flex-col max-lg:items-end">
      <StatusBadge tone={LEG_TONE[st]} label={st === "paid" ? (emp ? "Received" : "Paid") : st === "overdue" ? "Overdue" : "Pending"} />
      <p className="nums mt-1.5 text-sm text-foreground">{overdue ? `${monthName(m.month)} overdue` : doneOn ? formatDate(doneOn) : pending}</p>
      <p className="nums text-xs text-text-subtle">Due {ordinal(day)} monthly</p>
    </div>
  );
}

/**
 * Active or past payroll as one table (the same rows-and-stacking the old payroll tab used): who and what, the terms, the two
 * legs of this month's money, the tenure bar, and the two actions. Past rows are read-only: when it ended and why replace the legs.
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
  const active = mode === "active";
  const heads: [string, string][] = active
    ? [["Hire", "lg:w-[22%]"], ["Terms", "lg:w-[19%]"], ["Employer → us", "lg:w-[15%]"], ["Us → candidate", "lg:w-[15%]"], ["Tenure", "lg:w-[14%]"], ["", ""]]
    : [["Hire", "lg:w-[24%]"], ["Terms", "lg:w-[21%]"], ["Ended", "lg:w-[26%]"], ["Tenure", "lg:w-[14%]"], ["", ""]];
  return (
    <Panel bleed aria-label={active ? "Active payroll" : "Past payroll"}>
      <div data-stack>
        <Table className="lg:min-w-[60rem] lg:table-fixed">
          <caption className="sr-only">{active ? "Active payroll" : "Past payroll"}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {heads.map(([h, c], i) => (
                <TableHead key={i} scope="col" className={cn("h-11 bg-transparent px-3 py-2.5 text-[0.8125rem] font-medium text-text-subtle first:pl-[var(--admin-pad-panel)] last:pr-[var(--admin-pad-panel)]", c)}>
                  {h || <span className="sr-only">Actions</span>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {payrolls.map((p) => {
              const last = p.lastSalaryPaid;
              return (
                <TableRow key={p.id} className="border-[color:var(--admin-rule)] hover:bg-[color:var(--admin-panel-2)]">
                  <TableCell data-title="" className={CELL}>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.employerName}</p>
                      <p className="truncate">{p.candidateName}</p>
                      <p className="truncate text-xs text-text-subtle">{p.candidateEmail}</p>
                    </div>
                  </TableCell>
                  <TableCell data-label="Terms" className={CELL}>
                    <div className="min-w-0 max-lg:text-right">
                      <p className="nums font-medium">
                        {formatMoney(p.annualCtcMinor, p.currency, { zeroLabel: false })}
                        <span className="font-normal text-text-subtle"> a year · fee {feePct(p.feeBps)}</span>
                      </p>
                      <p className="nums text-xs text-text-subtle">
                        {last ? `Last paid ${formatMoney(last.amountMinor, p.currency, { zeroLabel: false })}, ${last.paidOn ? formatDate(last.paidOn) : monthLabel(last.month)}` : "Last paid: none yet"}
                      </p>
                    </div>
                  </TableCell>
                  {active ? (
                    <>
                      <TableCell data-label="Employer → us" className={CELL}>
                        <Leg p={p} today={today} leg="employer" />
                      </TableCell>
                      <TableCell data-label="Us → candidate" className={CELL}>
                        <Leg p={p} today={today} leg="candidate" />
                      </TableCell>
                    </>
                  ) : (
                    <TableCell data-label="Ended" className={CELL}>
                      <div className="min-w-0 max-lg:text-right">
                        <p className="nums font-medium">{p.deactivatedAt ? formatDate(p.deactivatedAt) : "—"}</p>
                        <p className="line-clamp-2 text-xs text-text-subtle">{p.deactivatedReason || "No reason given"}</p>
                      </div>
                    </TableCell>
                  )}
                  <TableCell data-label="Tenure" className={CELL}>
                    <TenureBar tenure={p.tenure} ended={!active} />
                  </TableCell>
                  <TableCell className={cn(CELL, "lg:text-right")}>
                    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                      {canWrite ? <PayrollFormDialog mode="edit" payroll={p} /> : null}
                      <PayrollMonthsDrawer payroll={p} canWrite={canWrite && active} today={today} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}
