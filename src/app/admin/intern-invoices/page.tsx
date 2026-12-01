import type { Metadata } from "next";

import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonLink } from "@/components/ui/button";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { AdminInvoicesView, type AdminInvoiceRow } from "@/components/admin/admin-invoices-view";
import { withFeeRoutes } from "@/lib/admin/intern-fee-route-load";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";

export const metadata: Metadata = {
  title: "Intern Invoices · Admin Ledger",
};

export default async function AdminInternInvoicesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  let rows: AdminInvoiceRow[] | null = null;
  try {
    rows = await withFeeRoutes(await loadInternInvoices());
  } catch (error) {
    console.error("[admin/intern-invoices] load failed", error);
  }

  return (
    <div>
      <AdminPageHeader
        title="Intern invoices"
        subtitle="Activation fees paid by interns, including interns marked paid outside checkout. Paid by shows who covered each fee: the intern, a college, a promo code or a full waiver."
        action={
          <ButtonLink href="/admin/transactions?source=intern" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
            Transactions
          </ButtonLink>
        }
      />
      {rows ? (
        <AdminInvoicesView kind="intern" layout="invoices" rows={rows} seller={getInvoiceSeller()} params={params} basePath="/admin/intern-invoices" />
      ) : (
        <Panel>
          <AdminLoadError what="intern payments" retryHref="/admin/intern-invoices" />
        </Panel>
      )}
    </div>
  );
}
