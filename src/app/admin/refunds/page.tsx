import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { listRefunds, type RefundListRow } from "@/lib/refunds/refunds-db";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { loadEmployerRefunds } from "@/lib/admin/employer-credits-load";
import { RefundsTable } from "./refunds-table";
import { EmployerRefundsView } from "./employer-refunds-view";

export const metadata = { title: "Refunds · Admin" };
export const dynamic = "force-dynamic";

const STATUSES = ["eligible", "review", "pending", "initiated", "refunded", "failed"];

export default async function AdminRefundsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const employerTab = params.tab === "employer";
  const tabs = (
    <AdminTabs
      label="Refunds"
      active={employerTab ? "employer" : "students"}
      items={[
        { key: "students", label: "Student refunds", href: "/admin/refunds" },
        { key: "employer", label: "Employer refunds", href: "/admin/refunds?tab=employer" },
      ]}
    />
  );
  if (employerTab) {
    const ledger = await loadEmployerRefunds().catch((error) => (console.error("[admin/refunds] employer load failed", error), null));
    return (
      <div className="container-page section-y space-y-6">
        <AdminPageHeader title="Refunds" subtitle="Money returned to companies on their orders, by Razorpay or bank transfer." className="!mb-0" />
        {tabs}
        {ledger ? <EmployerRefundsView {...ledger} /> : <Panel><AdminLoadError what="employer refunds" retryHref="/admin/refunds?tab=employer" /></Panel>}
      </div>
    );
  }
  const req = parsePageRequest(params);
  const status = STATUSES.includes(params.status ?? "") ? params.status : undefined;
  const reason = params.reason?.slice(0, 60) || undefined;

  let data: { rows: RefundListRow[]; total: number } | null = null;
  try {
    data = await listRefunds({ status, reason, limit: req.perPage, offset: req.offset });
  } catch (error) {
    console.error("[admin/refunds] load failed", error);
  }

  return (
    <div className="container-page section-y">
      <AdminPageHeader title="Refunds" subtitle="Students who paid the activation fee and then received a college drive seat." />
      <div className="mb-[var(--admin-gap)] lg:mb-6">{tabs}</div>
      <Panel>
        {data ? (
          <RefundsTable rows={data.rows} total={data.total} page={req.page} perPage={req.perPage} status={status ?? ""} reason={reason ?? ""} statuses={STATUSES} />
        ) : (
          <AdminLoadError what="the refunds list" retryHref="/admin/refunds" />
        )}
      </Panel>
    </div>
  );
}
