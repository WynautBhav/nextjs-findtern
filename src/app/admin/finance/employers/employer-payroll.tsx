import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { PayrollTab } from "@/components/admin/invoices/payroll-tab";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { employerTabItems, financeHref } from "@/lib/admin/finance/contract";
import { allows } from "@/lib/admin/permissions";
import { loadPayrollPlacements } from "@/lib/admin/payroll-load";
import { getSession } from "@/lib/auth";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { todayIst } from "@/lib/offer";

/**
 * Billing › Employers › Payroll (owner tab list, 4 Dec 2026): the monthly payroll invoice of each full-time hire abroad,
 * the same screen and data as Invoices › Payroll (`PayrollTab`, `loadPayrollPlacements`), under the Employers tabs.
 */
export async function EmployerPayroll() {
  const seller = getInvoiceSeller();
  const [placements, session] = await Promise.all([
    loadPayrollPlacements(seller).catch((e) => (console.error("[finance/employers] payroll load", e), null)),
    getSession(),
  ]);
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle="Monthly payroll invoices for full-time hires abroad." />
      <ViewTabs label="Employer billing" active="payroll" items={employerTabItems()} />
      {placements ? (
        <PayrollTab placements={placements} wire={seller.wire} canWrite={allows(session?.permissions, ["transactions:write"])} today={todayIst()} />
      ) : (
        <Panel>
          <AdminLoadError what="the payroll placements" retryHref={financeHref("employers", { view: "payroll" })} />
        </Panel>
      )}
    </div>
  );
}
