import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { canWrite } from "@/lib/admin/permissions";
import { loadGuaranteeRefunds } from "@/lib/admin/guarantee-refunds-load";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { listRefunds, type RefundListRow } from "@/lib/refunds/refunds-db";
import { GuaranteeTab } from "./guarantee-tab";
import { loadEmployerRefunds } from "@/lib/admin/employer-credits-load";
import { RefundsTable } from "./refunds-table";
import { EmployerRefundsView } from "./employer-refunds-view";

export const metadata = { title: "Refunds · Admin" };
export const dynamic = "force-dynamic";

const STATUSES = ["eligible", "review", "pending", "initiated", "refunded", "failed"];

const SUBTITLE = {
  queue: "Students who paid the activation fee and then received a college drive seat.",
  guarantee: "Students whose 6-month placement guarantee has run or is running, and the refund each is owed.",
  employer: "Money returned to companies on their orders, by Razorpay or bank transfer.",
} as const;

export default async function AdminRefundsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const tab = params.tab === "guarantee" ? "guarantee" : params.tab === "employer" ? "employer" : "queue";
  const req = parsePageRequest(params);
  const status = STATUSES.includes(params.status ?? "") ? params.status : undefined;
  const reason = params.reason?.slice(0, 60) || undefined;
  const mayRefund = canWrite((await getSession())?.permissions, "/api/admin/refunds");

  let data: { rows: RefundListRow[]; total: number } | null = null;
  let guarantee: Awaited<ReturnType<typeof loadGuaranteeRefunds>> | null = null;
  let employer: Awaited<ReturnType<typeof loadEmployerRefunds>> | null = null;
  try {
    if (tab === "employer") employer = await loadEmployerRefunds();
    else if (tab === "guarantee") guarantee = await loadGuaranteeRefunds();
    else data = await listRefunds({ status, reason, limit: req.perPage, offset: req.offset });
  } catch (error) {
    console.error("[admin/refunds] load failed", error);
  }

  return (
    <div className="container-page section-y space-y-6 lg:space-y-8">
      <AdminPageHeader title="Refunds" subtitle={SUBTITLE[tab]} className="!mb-0" />
      <AdminTabs
        label="Refund lists"
        active={tab}
        items={[
          { key: "queue", label: "Refund queue", href: "/admin/refunds" },
          { key: "guarantee", label: "Guarantee refunds", href: "/admin/refunds?tab=guarantee" },
          { key: "employer", label: "Employer refunds", href: "/admin/refunds?tab=employer" },
        ]}
      />
      {tab === "employer" ? (
        employer ? <EmployerRefundsView {...employer} /> : <Panel><AdminLoadError what="employer refunds" retryHref="/admin/refunds?tab=employer" /></Panel>
      ) : tab === "guarantee" ? (
        guarantee ? (
          <GuaranteeTab rows={guarantee.rows} notStarted={guarantee.notStarted} params={params} mayRefund={mayRefund} now={new Date()} />
        ) : (
          <Panel>
            <AdminLoadError what="the guarantee refunds" retryHref="/admin/refunds?tab=guarantee" />
          </Panel>
        )
      ) : (
        <Panel>
          {data ? (
            <RefundsTable rows={data.rows} total={data.total} page={req.page} perPage={req.perPage} status={status ?? ""} reason={reason ?? ""} statuses={STATUSES} />
          ) : (
            <AdminLoadError what="the refunds list" retryHref="/admin/refunds" />
          )}
        </Panel>
      )}
    </div>
  );
}
