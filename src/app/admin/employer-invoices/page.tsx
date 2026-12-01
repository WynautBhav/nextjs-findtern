import type { Metadata } from "next";

import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { ChipLinks } from "@/components/admin/report-range";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonLink } from "@/components/ui/button";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { AdminInvoicesView, type AdminInvoiceRow } from "@/components/admin/admin-invoices-view";
import { loadCollegeOrders } from "@/lib/admin/college-orders-load";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { isInvoiceRow } from "@/lib/admin/invoice-scope";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";

export const metadata: Metadata = {
  title: "Employer Invoices · Admin Ledger",
};

export default async function AdminEmployerInvoicesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const college = params.source === "college";
  let rows: AdminInvoiceRow[] | null = null;
  let uncounted: Set<string> | undefined;
  try {
    if (college) rows = (await loadCollegeOrders()).filter(isInvoiceRow);
    else {
      const loaded = await loadOrders();
      rows = loaded.rows.filter(isInvoiceRow);
      uncounted = loaded.uncounted;
    }
  } catch (error) {
    console.error("[admin/employer-invoices] load failed", error);
  }

  return (
    <div>
      <AdminPageHeader
        title="Employer invoices"
        subtitle={
          college
            ? "Tax invoices for college drive seat orders that have been paid."
            : "Tax invoices for employer orders that have been paid, refunded ones included. Unpaid checkouts stay on Orders."
        }
        action={
          <>
            <ButtonLink href={college ? "/admin/orders?source=college" : "/admin/orders"} variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Orders
            </ButtonLink>
            <ButtonLink href="/admin/transactions" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Transactions
            </ButtonLink>
          </>
        }
      />
      <div className="mb-[var(--admin-gap)] lg:mb-6">
        <ChipLinks
          label="Invoice type"
          items={[
            { href: "/admin/employer-invoices", label: "Employer", current: !college },
            { href: "/admin/employer-invoices?source=college", label: "College", current: college },
          ]}
        />
      </div>
      {rows ? (
        <AdminInvoicesView
          kind={college ? "college" : "employer"}
          layout="invoices"
          rows={rows}
          seller={getInvoiceSeller()}
          params={params}
          basePath="/admin/employer-invoices"
          uncounted={uncounted}
          settledOnly
        />
      ) : (
        <Panel>
          <AdminLoadError what={college ? "college invoices" : "employer invoices"} retryHref={college ? "/admin/employer-invoices?source=college" : "/admin/employer-invoices"} />
        </Panel>
      )}
    </div>
  );
}
