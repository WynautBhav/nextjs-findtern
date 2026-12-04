import { EmployerInvoicesTable } from "@/components/admin/finance/employer-invoices-table";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { formatMoneyTotal } from "@/lib/admin/billing/currency";
import { employerLeadTabs, financeHref, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import { invoiceTotals, type EmployerInvoiceRow } from "@/lib/admin/finance/employer-invoices";
import { loadEmployerInvoices } from "@/lib/admin/finance/employer-invoices-load";

const count = (n: number, noun: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? noun : `${noun}s`}`;
const split = (m: { inr: number; usd: number }) => (m.inr || m.usd ? formatMoneyTotal(m, "split") : "nothing");

/** The header's one line: what was invoiced and what is still to be (₹ and $ apart). */
function finding(rows: EmployerInvoiceRow[]): string {
  const t = invoiceTotals(rows);
  return `${count(t.paidCount, "invoice")} · ${split(t.paid)} invoiced · ${split(t.pending)} waiting on ${count(t.pendingCount, "payment")}.`;
}

/** Billing › Employers › Invoices: every employer invoice with its category, promo, GST and a link to the document. */
export async function EmployerInvoices() {
  const rows = await loadEmployerInvoices().catch((e) => (console.error("[finance/employers] invoices load", e), null));
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={rows ? finding(rows) : undefined} />
      <ViewTabs label="Employer billing" active="invoices" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {rows ? (
        <EmployerInvoicesTable rows={rows} />
      ) : (
        <Panel>
          <AdminLoadError what="the invoices" retryHref={financeHref("employers", { view: "invoices" })} />
        </Panel>
      )}
    </div>
  );
}
