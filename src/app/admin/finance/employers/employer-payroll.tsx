import Link from "next/link";

import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { PayrollTab } from "@/components/admin/invoices/payroll-tab";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { PayrollFormDialog } from "@/components/admin/payroll/payroll-form-dialog";
import { PayrollInsights } from "@/components/admin/payroll/payroll-insights";
import { PayrollList } from "@/components/admin/payroll/payroll-list";
import { employerTabItems, financeHref } from "@/lib/admin/finance/contract";
import { allows } from "@/lib/admin/permissions";
import { loadPayrollPlacements } from "@/lib/admin/payroll-load";
import { loadPayrollOverview } from "@/lib/admin/payroll/load";
import { getSession } from "@/lib/auth";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { todayIst } from "@/lib/offer";
import { cn } from "@/lib/utils";

const BASE = financeHref("employers");
/** `?view=payroll` plus the sub-view (`pv`): active is the default and carries no param. */
const payrollHref = (pv: "active" | "past" | "abroad") => `${BASE}?view=payroll${pv === "active" ? "" : `&pv=${pv}`}`;

/**
 * Billing › Employers › Payroll (owner brief, 4 Dec 2026): the payrolls Findtern runs for hires abroad, Active (default) and
 * Past, with the alerts and SLA above and Create / Edit / Months & invoices in place. `?pv=abroad` keeps the older
 * timesheet-and-invoice screen (`PayrollTab`) reachable, so nothing that was here is lost.
 */
export async function EmployerPayroll({ pv }: { pv?: string }) {
  if (pv === "abroad") return <Abroad />;
  const [overview, session] = await Promise.all([
    loadPayrollOverview(todayIst()).catch((e) => (console.error("[finance/employers] payroll load", e), null)),
    getSession(),
  ]);
  const canWrite = allows(session?.permissions, ["transactions:write"]);
  const mode = pv === "past" ? "past" : "active";
  const tabs = [
    { key: "active", label: "Active payroll", n: overview?.active.length },
    { key: "past", label: "Past payroll", n: overview?.past.length },
  ] as const;
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle="Payroll we run for placed candidates, month by month." />
      <ViewTabs label="Employer billing" active="payroll" items={employerTabItems()} />
      {overview ? (
        <>
          <PayrollInsights overview={overview} />
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-[color:var(--admin-rule)]">
            <nav aria-label="Payroll lists" className="-mb-px flex gap-5">
              {tabs.map((t) => (
                <Link
                  key={t.key}
                  href={payrollHref(t.key)}
                  aria-current={t.key === mode ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    t.key === mode ? "border-foreground font-medium text-foreground" : "border-transparent text-text-subtle hover:text-foreground",
                  )}
                >
                  {t.label}
                  <span className="nums text-xs tabular-nums text-text-subtle">({t.n})</span>
                </Link>
              ))}
            </nav>
            {canWrite ? (
              <div className="pb-1.5">
                <PayrollFormDialog mode="create" />
              </div>
            ) : null}
          </div>
          <PayrollList payrolls={mode === "active" ? overview.active : overview.past} mode={mode} canWrite={canWrite} today={overview.today} />
        </>
      ) : (
        <Panel>
          <AdminLoadError what="the payroll" retryHref={payrollHref("active")} />
        </Panel>
      )}
      <p className="pt-1 text-sm text-text-subtle">
        Payroll invoices for full-time hires abroad are in{" "}
        <Link href={payrollHref("abroad")} className="font-medium text-foreground underline underline-offset-2 hover:text-text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          Invoices › Payroll
        </Link>
      </p>
    </div>
  );
}

/** The earlier screen, unchanged: a timesheet and invoice per period for each paid full-time hire abroad. */
async function Abroad() {
  const seller = getInvoiceSeller();
  const [placements, session] = await Promise.all([
    loadPayrollPlacements(seller).catch((e) => (console.error("[finance/employers] payroll abroad load", e), null)),
    getSession(),
  ]);
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle="Monthly payroll invoices for full-time hires abroad." />
      <ViewTabs label="Employer billing" active="payroll" items={employerTabItems()} />
      <Link href={payrollHref("active")} className="inline-flex min-h-11 items-center text-sm text-text-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        ← Back to payroll
      </Link>
      {placements ? (
        <PayrollTab placements={placements} wire={seller.wire} canWrite={allows(session?.permissions, ["transactions:write"])} today={todayIst()} />
      ) : (
        <Panel>
          <AdminLoadError what="the payroll placements" retryHref={payrollHref("abroad")} />
        </Panel>
      )}
    </div>
  );
}
