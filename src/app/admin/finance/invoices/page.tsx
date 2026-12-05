import type { Metadata } from "next";

import { BillingInvoicesTable } from "@/components/admin/finance/billing-invoices-table";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { loadBillingInvoices } from "@/lib/admin/finance/billing-invoices-load";
import { financeHref } from "@/lib/admin/finance/contract";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";

export const metadata: Metadata = { title: "Invoices & billing · Finance · Admin" };
export const dynamic = "force-dynamic";

/**
 * Billing & payments › Invoices & billing (owner notebook and spec, 5 Dec 2026): the title, the filter bar and the
 * invoice list, nothing else (no view tabs, no counts). Older `?view=` links (manual, credit notes) open this list too.
 */
export default async function FinanceInvoicesPage() {
  const [rows, session] = await Promise.all([loadBillingInvoices().catch((e) => (console.error("[finance/invoices] load", e), null)), getSession()]);
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="invoices" />
      {rows ? (
        <BillingInvoicesTable rows={rows} canSend={allows(session?.permissions, ["transactions:write"])} />
      ) : (
        <Panel>
          <AdminLoadError what="the invoices" retryHref={financeHref("invoices")} />
        </Panel>
      )}
    </div>
  );
}
