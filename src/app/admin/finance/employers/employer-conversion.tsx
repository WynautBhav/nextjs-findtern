import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerConversionTable } from "@/components/admin/finance/employer-conversion-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { formatMoneyTotal } from "@/lib/admin/billing/currency";
import { employerTabItems, financeHref } from "@/lib/admin/finance/contract";
import { conversionSummary, type ConversionRow } from "@/lib/admin/finance/employer-conversion";
import { loadEmployerConversions } from "@/lib/admin/finance/employer-conversion-load";

/** The header's one line: fees received and still to come, ₹ and $ apart. */
function finding(rows: ConversionRow[]): string {
  if (!rows.length) return "No full-time conversion offers yet.";
  const s = conversionSummary(rows);
  const got = s.paid.inr || s.paid.usd ? formatMoneyTotal(s.paid, "split") : "Nothing";
  const due = s.due.inr || s.due.usd ? ` · ${formatMoneyTotal(s.due, "split")} to collect` : "";
  return `${got} received${due}.`;
}

/** Billing › Employers › Full-time conversion (owner tab list, 4 Dec 2026): every offer that converts a hired intern, its fee and whether it is paid. */
export async function EmployerConversion() {
  const rows = await loadEmployerConversions().catch((e) => (console.error("[finance/employers] conversion load", e), null));
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={rows ? finding(rows) : undefined} />
      <ViewTabs label="Employer billing" active="conversion" items={employerTabItems()} />
      {rows ? (
        <EmployerConversionTable rows={rows} />
      ) : (
        <Panel>
          <AdminLoadError what="the full-time conversions" retryHref={financeHref("employers", { view: "conversion" })} />
        </Panel>
      )}
    </div>
  );
}
