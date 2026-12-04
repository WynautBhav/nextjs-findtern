import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerStipendTable } from "@/components/admin/finance/employer-stipend-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { formatMoneyTotal } from "@/lib/admin/billing/currency";
import { employerLeadTabs, financeHref, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import { stipendSummary } from "@/lib/admin/finance/employer-stipend";
import { loadEmployerStipend, type EmployerStipend } from "@/lib/admin/finance/employer-stipend-load";

/** The header's one line: what is still to come in (₹ and $ apart) and how much of it is late. */
function finding(rows: EmployerStipend["rows"]): string {
  const s = stipendSummary(rows);
  if (!s.total) return "No company owes a stipend right now.";
  return `${formatMoneyTotal(s.toReceive, "split")} to receive · ${s.counts.overdue} overdue`;
}

/** Billing › Employers › Stipend: the stipend months companies still owe Findtern on running internships. */
export async function EmployerStipend() {
  const data = await loadEmployerStipend().catch((e) => (console.error("[finance/employers] stipend load", e), null));
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={data ? finding(data.rows) : undefined} />
      <ViewTabs label="Employer billing" active="stipend" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {data ? (
        <EmployerStipendTable rows={data.rows} lastNudge={data.lastNudge} nowMs={data.nowMs} />
      ) : (
        <Panel>
          <AdminLoadError what="the stipend" retryHref={financeHref("employers", { view: "stipend" })} />
        </Panel>
      )}
    </div>
  );
}
