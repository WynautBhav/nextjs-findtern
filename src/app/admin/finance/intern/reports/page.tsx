import type { Metadata } from "next";
import Link from "next/link";
import { Download } from "lucide-react";

import { DateRangeForm } from "@/components/admin/date-range-form";
import { FILTER_BUTTON, FilterBar, FilterField } from "@/components/admin/filter-controls";
import { FlowChart } from "@/components/admin/finance/overview-blocks";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { InternReportsTable } from "@/components/admin/finance/intern-reports-table";
import { AdminLoadError, Panel, PanelHeader } from "@/components/admin/panel";
import { internTabPath } from "@/lib/admin/finance/contract";
import { internReport, reportRange, type ReportRow } from "@/lib/admin/finance/intern-reports";
import { loadInternReportInput } from "@/lib/admin/finance/intern-reports-load";
import { flattenParams, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Intern reports · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { decimals: 2, zeroLabel: false });
const paidOut = (r: ReportRow) => r.refundsMinor + r.stipendMinor + r.bonusMinor + r.payrollMinor;

/** Billing & payments › Intern › Reports: what the intern side took in and paid out each month, and what was left. */
export default async function InternReportsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const range = reportRange(params, new Date());
  const typed = Boolean(params.from || params.to);
  const when = typed || range.clamped ? `${formatDate(range.from)} to ${formatDate(range.to)}` : "the last year";

  let report: ReturnType<typeof internReport> | null = null;
  try {
    report = internReport(await loadInternReportInput(), range);
  } catch (e) {
    console.error("[finance/intern/reports] load failed", e);
  }

  const exportParams = { from: range.from, to: range.to };
  const subtitle = report
    ? `${report.total.netMinor < 0 ? "Paid out ahead of fees" : "Net"} ${inr(Math.abs(report.total.netMinor))} over ${when}: ${inr(report.total.feesMinor)} received, ${inr(paidOut(report.total))} paid out`
    : undefined;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="reports" subtitle={subtitle} />
      {report ? (
        <>
          <FlowChart
            monthly={report.rows.map((r) => ({ month: r.month, inMinor: r.feesMinor, outMinor: paidOut(r) }))}
            title="Fees in, money out"
            description={`${when} · refunds, stipends, bonuses and payroll go below the line`}
            labels={{ in: "Fees in", out: "Paid out" }}
          />
          <Panel>
            <PanelHeader title="By month" description={range.clamped ? "Showing the last 24 months of the range you picked." : undefined} />
            <div className="px-[var(--admin-pad-panel)] pt-3 pb-3">
              <FilterBar name="report">
                <DateRangeForm params={params} fromLabel="From" toLabel="To" />
                <FilterField>
                  <Link href={`${internTabPath("invoices")}${toQueryString(exportParams)}`} className={FILTER_BUTTON}>
                    See these invoices
                  </Link>
                </FilterField>
                <FilterField>
                  <a href={`/api/admin/finance/intern/reports/export${toQueryString(exportParams)}`} className={FILTER_BUTTON}>
                    <Download className="size-4" aria-hidden />
                    CSV
                  </a>
                </FilterField>
              </FilterBar>
            </div>
            <InternReportsTable rows={report.rows} total={report.total} />
          </Panel>
        </>
      ) : (
        <Panel>
          <AdminLoadError what="the intern report" retryHref={internTabPath("reports")} />
        </Panel>
      )}
    </div>
  );
}
