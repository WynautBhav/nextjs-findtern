import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerRefundsTable } from "@/components/admin/finance/employer-refunds-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { formatMoneyTotal } from "@/lib/admin/billing/currency";
import { employerLeadTabs, financeHref, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import { refundCasesSummary, type RefundCase } from "@/lib/admin/finance/employer-refund-cases";
import { loadEmployerRefundCases } from "@/lib/admin/finance/employer-refund-cases-load";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { todayIst } from "@/lib/offer";

/** The header's one line: what is still owed back (₹ and $ apart), what needs a look, what went back so far. */
function finding(rows: RefundCase[], today: string): string {
  const s = refundCasesSummary(rows, today);
  const owed = s.toRefund.inr || s.toRefund.usd ? formatMoneyTotal(s.toRefund, "split") : "Nothing";
  const parts = [`${owed} to refund on ${s.counts.to_refund} ${s.counts.to_refund === 1 ? "case" : "cases"}`];
  if (s.unknown) parts.push(`${s.unknown} with no amount`);
  if (s.counts.check) parts.push(`${s.counts.check} to check`);
  if (s.nextGatewayDay) parts.push(`next Razorpay last day ${formatDate(`${s.nextGatewayDay}T06:00:00Z`)}`);
  parts.push(`${s.refunded.inr || s.refunded.usd ? formatMoneyTotal(s.refunded, "split") : "nothing"} refunded so far`);
  return `${parts.join(" · ")}.`;
}

/** Billing › Employers › Refunds: every case where money could go back to a company, worked out from the system. */
export async function EmployerRefunds() {
  const today = todayIst();
  const [rows, session] = await Promise.all([loadEmployerRefundCases().catch((e) => (console.error("[finance/employers] refunds load", e), null)), getSession()]);
  const mayWrite = allows(session?.permissions, ["transactions:write"]);
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={rows ? finding(rows, today) : undefined} />
      <ViewTabs label="Employer billing" active="refunds" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {rows ? (
        <EmployerRefundsTable rows={rows} canWrite={mayWrite} today={today} />
      ) : (
        <Panel>
          <AdminLoadError what="the refunds" retryHref={financeHref("employers", { view: "refunds" })} />
        </Panel>
      )}
    </div>
  );
}
