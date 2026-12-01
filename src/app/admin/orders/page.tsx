import type { Metadata } from "next";

import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { ChipLinks } from "@/components/admin/report-range";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { ButtonLink } from "@/components/ui/button";
import { getInvoiceSeller } from "@/lib/invoice-seller";
import { AdminInvoicesView, type AdminInvoiceRow } from "@/components/admin/admin-invoices-view";
import { loadCollegeOrders } from "@/lib/admin/college-orders-load";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";

export const metadata: Metadata = {
  title: "Orders · Admin Ledger",
};

export default async function AdminOrdersPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const college = params.source === "college";
  let rows: AdminInvoiceRow[] | null = null;
  let uncounted: Set<string> | undefined;
  try {
    if (college) rows = await loadCollegeOrders();
    else ({ rows, uncounted } = await loadOrders());
  } catch (error) {
    console.error("[admin/orders] load failed", error);
  }

  return (
    <div>
      <AdminPageHeader
        title="Orders"
        subtitle={
          college
            ? "Every college drive seat order, paid or not. Each paid order is invoiced through its seat batch; see Transactions for all money in."
            : "Every employer checkout, paid or not. The totals cover employer orders only (not intern fees or college seats; see Transactions for all money in). Test employers are listed but never counted as revenue. Payroll invoices for full-time hires abroad are under Invoices."
        }
        action={
          <>
            <ButtonLink href="/admin/invoices?tab=payroll" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Payroll invoices
            </ButtonLink>
            <ButtonLink href="/admin/transactions" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
              Transactions
            </ButtonLink>
          </>
        }
      />
      <div className="mb-[var(--admin-gap)] lg:mb-6">
        <ChipLinks
          label="Order type"
          items={[
            { href: "/admin/orders", label: "Employer", current: !college },
            { href: "/admin/orders?source=college", label: "College", current: college },
          ]}
        />
      </div>
      {rows ? (
        <AdminInvoicesView
          kind={college ? "college" : "employer"}
          layout="orders"
          rows={rows}
          seller={getInvoiceSeller()}
          params={params}
          basePath="/admin/orders"
          uncounted={uncounted}
        />
      ) : (
        <Panel>
          <AdminLoadError what={college ? "college orders" : "employer orders"} retryHref={college ? "/admin/orders?source=college" : "/admin/orders"} />
        </Panel>
      )}
    </div>
  );
}
